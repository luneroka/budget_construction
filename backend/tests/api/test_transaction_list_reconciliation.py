"""« Devis et factures » lists the rows behind each Dashboard amount (spec
2026-12-19, criteria 2, 3, 20 and 21).

The page picks the rows of each amount from the transaction list, apart from
the engine. These are its rules (`frontend/src/lib/transactionWorkspace.ts`,
whose unit test runs the same cases): the TTC sum of each amount's rows in
the list must equal the dashboard's figure to the cent.

One project holds every quote and invoice status, a soft-deleted devis and
facture, a lot with invoices only, rows without supplier and the rows of a
soft-deleted supplier; a second project of the same user holds rows that
never reach the first one's list. VAT is not 0, so TTC carries cents.
"""

from collections.abc import Callable
from decimal import Decimal
from typing import Any

import pytest
from httpx import AsyncClient

from tests.helpers import (
    ProjectContext,
    create_project_context,
    create_supplier,
    create_transaction,
    global_lot_id,
    invoice_payload,
    quote_payload,
)

Row = dict[str, Any]

# Each dashboard figure, and the rows of the list that make it.
AMOUNT_RULES: dict[str, Callable[[Row], bool]] = {
    # « Coût prévu »: the validated devis.
    'planned_cost_ttc': lambda row: (
        row['transaction_type'] == 'quote' and row['quote_status'] == 'validated'
    ),
    # « Facturé »: every facture.
    'invoiced_amount_ttc': lambda row: row['transaction_type'] == 'invoice',
    # « Payé »
    'paid_invoice_amount_ttc': lambda row: (
        row['transaction_type'] == 'invoice' and row['invoice_status'] == 'paid'
    ),
    # « À payer »: unpaid and on hold.
    'to_pay_amount_ttc': lambda row: (
        row['transaction_type'] == 'invoice'
        and row['invoice_status'] in ('unpaid', 'on_hold')
    ),
}


def _quote(lot_id: int, amount: str, status: str, **extra: object) -> Row:
    return quote_payload(
        lot_id, amount_ht=amount, vat_rate='20.00', quote_status=status, **extra
    )


def _invoice(lot_id: int, amount: str, status: str, **extra: object) -> Row:
    payment = {'payment_date': '2026-06-20'} if status == 'paid' else {}
    return invoice_payload(
        lot_id,
        amount_ht=amount,
        vat_rate='5.50',
        invoice_status=status,
        **payment,
        **extra,
    )


async def _fill(
    client: AsyncClient, context: ProjectContext, rows: list[Row]
) -> list[Row]:
    return [await create_transaction(client, context, row) for row in rows]


async def _get(client: AsyncClient, context: ProjectContext, path: str) -> Any:
    response = await client.get(
        f'/projects/{context.project_id}/{path}', headers=context.headers
    )
    assert response.status_code == 200, response.text
    return response.json()


def _sum_ttc(rows: list[Row]) -> Decimal:
    return sum((Decimal(row['amount_ttc']) for row in rows), Decimal('0'))


class Scenario:
    first: ProjectContext
    second: ProjectContext
    deleted_ids: set[int]
    binned_supplier: int
    other_project_ids: set[int]


@pytest.fixture
async def scenario(client: AsyncClient) -> Scenario:
    s = Scenario()
    s.first = await create_project_context(client, email='reconcile@example.com')
    second = await client.post(
        '/projects/', headers=s.first.headers, json={'name': 'Garage'}
    )
    assert second.status_code == 201, second.text
    s.second = ProjectContext(
        access_token=s.first.access_token,
        user_id=s.first.user_id,
        project_id=second.json()['id'],
    )

    lot_02 = await global_lot_id('02')
    lot_03 = await global_lot_id('03')
    invoices_only_lot = await global_lot_id('05')
    mason = await create_supplier(client, s.first, 'Maçon Durand')
    s.binned_supplier = await create_supplier(client, s.first, 'Ancien artisan')

    await _fill(
        client,
        s.first,
        [
            # Every quote status.
            _quote(lot_02, '1000.13', 'validated', supplier_id=mason),
            _quote(lot_02, '400.27', 'to_confirm', supplier_id=mason),
            _quote(lot_02, '300.31', 'to_negotiate', supplier_id=mason),
            _quote(lot_02, '900.49', 'rejected', supplier_id=mason),
            # Every invoice status.
            _invoice(lot_02, '600.17', 'paid', supplier_id=mason),
            _invoice(lot_02, '50.33', 'on_hold', supplier_id=mason),
            _invoice(lot_02, '75.21', 'unpaid', supplier_id=mason),
            # Without supplier.
            _quote(lot_03, '100.07', 'validated'),
            _invoice(lot_03, '150.11', 'unpaid'),
            # A lot with invoices only.
            _invoice(invoices_only_lot, '80.09', 'paid'),
            _invoice(invoices_only_lot, '20.03', 'on_hold'),
            # The rows of a supplier binned below: still counted.
            _quote(lot_03, '250.19', 'validated', supplier_id=s.binned_supplier),
            _invoice(lot_03, '130.23', 'unpaid', supplier_id=s.binned_supplier),
        ],
    )

    # Soft-deleted devis and facture: neither listed nor counted.
    deleted = await _fill(
        client,
        s.first,
        [
            _quote(lot_02, '5000.01', 'validated', supplier_id=mason),
            _invoice(lot_02, '999.99', 'unpaid', supplier_id=mason),
        ],
    )
    for row in deleted:
        response = await client.delete(
            f'{s.first.transactions_url}{row["id"]}', headers=s.first.headers
        )
        assert response.status_code == 200, response.text
    s.deleted_ids = {row['id'] for row in deleted}

    binned = await client.delete(
        f'/suppliers/{s.binned_supplier}', headers=s.first.headers
    )
    assert binned.status_code == 200, binned.text

    # The second project: never in the first one's list or figures.
    others = await _fill(
        client,
        s.second,
        [
            _quote(lot_02, '7000.00', 'validated'),
            _quote(lot_02, '700.00', 'to_confirm'),
            _invoice(lot_02, '3000.00', 'paid'),
            _invoice(lot_02, '300.00', 'on_hold'),
        ],
    )
    s.other_project_ids = {row['id'] for row in others}
    return s


@pytest.mark.parametrize('project', ['first', 'second'])
async def test_each_amount_is_the_sum_of_its_listed_rows(
    client: AsyncClient, scenario: Scenario, project: str
) -> None:
    context: ProjectContext = getattr(scenario, project)
    listed = await _get(client, context, 'transactions/')
    overview = await _get(client, context, 'dashboard/financial-overview')

    for figure, rule in AMOUNT_RULES.items():
        rows = [row for row in listed if rule(row)]
        assert rows, figure
        assert _sum_ttc(rows) == Decimal(overview[figure]), figure


async def test_the_list_holds_the_active_rows_of_its_project_only(
    client: AsyncClient, scenario: Scenario
) -> None:
    listed = await _get(client, scenario.first, 'transactions/')
    listed_ids = {row['id'] for row in listed}

    assert len(listed) == 13
    assert listed_ids.isdisjoint(scenario.deleted_ids)
    assert listed_ids.isdisjoint(scenario.other_project_ids)
    binned_rows = [
        row for row in listed if row['supplier_id'] == scenario.binned_supplier
    ]
    assert len(binned_rows) == 2
    assert {row['quote_status'] for row in listed} >= {
        'validated',
        'to_confirm',
        'to_negotiate',
        'rejected',
    }
    assert {row['invoice_status'] for row in listed} >= {
        'paid',
        'unpaid',
        'on_hold',
    }


async def test_pending_quotes_count_the_dashboard_widget(
    client: AsyncClient, scenario: Scenario
) -> None:
    listed = await _get(client, scenario.first, 'transactions/')
    widget = await _get(client, scenario.first, 'dashboard/widgets/quotes-to-follow-up')

    # « Devis en attente »: to confirm or to negotiate.
    pending = [
        row
        for row in listed
        if row['transaction_type'] == 'quote'
        and row['quote_status'] in ('to_confirm', 'to_negotiate')
    ]
    assert len(pending) == widget['count'] == 2


async def test_invoices_to_pay_count_the_dashboard_widget(
    client: AsyncClient, scenario: Scenario
) -> None:
    listed = await _get(client, scenario.first, 'transactions/')
    widget = await _get(client, scenario.first, 'dashboard/widgets/unpaid-invoices')

    # « Factures à payer » lists the rows of À payer: unpaid and on hold.
    to_pay = [row for row in listed if AMOUNT_RULES['to_pay_amount_ttc'](row)]
    assert widget['count'] == len(to_pay) == 5
    assert {item['invoice_status'] for item in widget['items']} == {
        'unpaid',
        'on_hold',
    }
