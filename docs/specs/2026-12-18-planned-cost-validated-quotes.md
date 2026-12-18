# Spec: « Coût prévu » = the active validated quotes

Decided by Yoann on 2026-12-18. Drafted by the product agent, which read
`docs/api/errors.md`, `docs/planning/ui_consistency_review_2026-09-19.md`,
summary §6 and §10, parts of §7 and §15, the 2026-11-19 money spec, and
the engine, screens and tests involved. No query was run.

## Goal

« Coût prévu » becomes the TTC sum of the active validated quotes, and
nothing else, so the end user reads the planned cost as what was agreed
by quote.

## Out of scope

- Facturé, Payé, À payer and the unpaid / on-hold split: same values as
  today.
- No overrun, remaining-to-invoice or "invoices without quote" signal, and
  no progress bar.
- No migration and no data change. `transactions.is_selected_budget` and
  the analytics views are untouched.
- Dashboard charts and widgets, the accounting export, and quote and
  invoice statuses.
- Renaming `planned_cost_ttc` or the « Coût prévu » / « Prévu » labels.

## Acceptance criteria

**Engine and API**

1. For every supplier group (« Sans fournisseur » included), lot, supplier
   and project, `planned_cost_ttc` is the TTC sum of its active
   `validated` quotes. Invoices, other quote statuses, soft-deleted
   transactions and hidden lots add nothing.
2. A group with a 200 € validated quote and 260 € of invoices plans 200 €.
   A group with invoices only plans 0 €.
3. `validated_quote_amount_ttc` is removed from the financial summary at
   every level and from the frontend types. `validated_quote_count` stays.
4. In the existing API scenario (`test_financial_engine_routes.py`; values
   derived from the test file, not run):

   | Figure                                 | Before  | New     |
   | -------------------------------------- | ------- | ------- |
   | Lot 02                                 | 1410.00 | 1300.00 |
   | Lot 02, second supplier (Morel)        | 260.00  | 200.00  |
   | Lot 02, « Sans fournisseur »           | 150.00  | 100.00  |
   | Invoices-only project lot              | 80.00   | 0.00    |
   | Morel over the project                 | 340.00  | 200.00  |
   | Project                                | 1990.00 | 1800.00 |

   Lot 03 stays 500.00, Durand stays 1500.00, and every Facturé, Payé and
   À payer assertion passes unchanged.

**Screens** (layout checked by eye; values come from the API)

5. Dashboard, project switcher, Lots page, lot page and supplier page show
   the new « Coût prévu » / « Prévu ».
6. The supplier Bilan card shows Coût prévu, Facturé, Payé and À payer.
   The « Devis validés » line and its separator are gone.
7. On a lot page, a supplier card with 0 € prévu shows « Prévu 0 € » with
   no « % du lot » badge. Other cards show their share of the lot's
   validated quotes. No card shows a badge when the lot's Coût prévu is 0.
8. Supplier cards on a lot page sort by Prévu, largest first, then by
   Facturé, largest first, then by the current grouping order. This keeps
   invoice-only suppliers in a useful order among themselves.

**Docs**

9. In `docs/architecture/batibudget_project_summary.md`:
   - §6.4 gets a new title and formula. It states that invoices without a
     quote count in Facturé, Payé and À payer only, so Payé + À payer can
     exceed Coût prévu, and it drops « Devis validés ».
   - The §7 supplier « Synthèse » bullet drops « Devis validés ».
   - §10 replaces the "larger of" line and the separate validated-quotes
     total.
   - §15 gains a row: "larger of validated quotes and invoices, per
     supplier and lot (2026-11 money model)" → "validated quotes only
     (2026-12-18)". The current decision in the older row that still states
     the max rule points to it.
10. `docs/specs/2026-11-19-money-model-and-screens.md` gets a short
    "superseded on 2026-12-18" note at the top, naming criteria 1, 3 and
    10 (the max rule and the « Devis validés » line). The rest of the text
    is not rewritten.

**Tests**

11. These are updated, and the backend and frontend suites pass:
    - `backend/tests/unit/test_financial_totals_invariants.py`: module
      docstring, max-rule cases, and `validated_quote_amount_ttc` added to
      the removed-figures check.
    - `backend/tests/api/test_financial_engine_routes.py`: values of
      criterion 4, the field list and the max-rule test names.
    - `frontend/src/lib/supplierStats.test.ts` and
      `supplierFormPage.test.ts`: the removed field.

    `test_lot_routes.py` should pass unchanged. The comments describing the
    max rule (engine, schema, `supplierStats.ts`, `api/types.ts`, Bilan
    card) are updated too.

## Project rules touched

- Summary §6.6: the backend computes the figure; the frontend only
  displays it.
- Summary §6.4: reversed by this spec, on the owner's decision.
- Summary §6.3: hidden lots still count nowhere.
- UI consistency review §2: the screen changes add no control and need no
  new style.
- `CLAUDE.md`, Team workflow: financial engine change, so `/feature`, then
  `/preflight` and a qa review before merge.
- `docs/api/errors.md`: no new or changed error.

## Risks

- **Figures drop at deploy.** Lots and suppliers with invoices only show
  0 € prévu. This was accepted.
- **Missing quote status.** A real quote left in `to_confirm` or
  `to_negotiate` no longer has invoices to cover for it in the plan.
- **Open tabs.** An old bundle may show a wrong « Devis validés » value on
  the supplier page until it reloads onto the new release.
- **Rollback** is a redeploy of the previous version; no data is involved.

## Choices made in the draft

1. `validated_quote_amount_ttc` is removed: kept, it would always equal
   `planned_cost_ttc`.
2. The « % du lot » badge is hidden at 0 € prévu.
3. Supplier cards use Facturé as the second sort key.
