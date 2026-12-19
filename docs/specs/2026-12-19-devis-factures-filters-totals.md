# Spec: « Devis et factures » shows what is inside each Dashboard amount

Approved by Yoann on 2026-12-19, revised the same day after trying the first build: the quick view pills give way to a Type and Statut filter. One concern, not split.

## Goal

A non-expert user can open « Devis et factures », press « Coût prévu », « Facturé », « Payé » or « À payer », and see exactly the devis and factures behind that amount. The same page answers "what is left to validate". There is no quotes-vs-invoices comparison here; that stays on the Lots page.

## Where the figures come from

- The four Dashboard cards are for the selected project only, TTC. Soft-deleted rows and hidden lots are excluded (`financial_engine.py`).

| Card | Devis and factures behind it |
|---|---|
| Coût prévu | devis `validated` |
| Facturé | all factures |
| Payé | factures `paid` |
| À payer | factures `unpaid` and `on_hold` |

- All four break down into a list of documents. A soft-deleted supplier's rows stay counted.
- The list endpoint returns every row of the project and pagination is done in the browser, so totals are computed over all filtered rows, not the current page.

## Screen

```text
[ Tous | Devis | Factures ]  |  Validés  En attente  Rejetés        [ Rechercher... ] [ Tous les lots v ]
```

1. **Four amount cards** under the page title, with the Dashboard's labels and amounts. Each is a button. No explanation line under the amount.
2. **One filter line.** On the left, the Type choice, then the Statut choices right after it. On the right, the search field then the lot select, at their current size, with the placeholder « Rechercher... ».
3. **Table:** the total line as its first strip, the rows, then a footer with the page size on the left and the pagination.

Type is a segmented control, 40px high like the fields. Statut is visibly secondary: smaller chips (32px) with no grey track, the selected one tinted, separated from Type by a thin vertical divider (no arrow or chevron). Both use 14px text or smaller.

| Type | Statut choices |
|---|---|
| Tous | none, nothing shows after Type |
| Devis | Tous · Validés · En attente · Rejetés |
| Factures | Toutes · Payées · À payer |

## Out of scope

- Any per-lot or per-supplier quotes-vs-invoices comparison, overrun signal or progress bar.
- Quick view pills, a « Documents manquants » button, Fournisseur and Date filters (they stay hidden), multi-select, saved filters.
- API shape, migration, engine formulas, statuses and the CSV export. The only backend change is which factures the Dashboard's « Factures à payer » widget lists (criterion 20).
- The Lots, lot and supplier pages, including the supplier's « Devis et factures » tab.
- The page size control of the Fournisseurs, Documents and Corbeille lists.
- Dashboard charts.

## Acceptance criteria

**Reconciliation**

1. The four cards show the same label and value as the Dashboard's, from the same backend figures, not from a sum made by the page.
2. For each card, the rows it lists (all pages) are exactly those in the figures table, and their TTC sum equals the card to the cent.
3. A backend test compares the transaction list with the dashboard figures on one project containing every quote and invoice status, a soft-deleted devis and facture, a factures-only lot, a row without supplier, a soft-deleted supplier and a second project. All four match.
4. A frontend unit test on the same cases checks which rows each choice keeps and each sum, with no floating-point drift.
5. After creating, editing or deleting a devis or facture, the cards, list and total line update without a reload.

**Cards, Type and Statut**

6. Pressing a card sets Type and Statut (Coût prévu: Devis + Validés; Facturé: Factures + Toutes; Payé: Factures + Payées; À payer: Factures + À payer), clears lot and search, and both controls show the choice. Pressing the selected card returns to « Tous ».
7. A card is marked selected whenever Type and Statut match it, however they were chosen.
8. Card amounts never change with filters. Lot and search can narrow a selected card's list; only the total line follows.
9. Choosing a Type resets Statut to « Tous » or « Toutes ». Choosing a Type or Statut keeps lot and search.
10. « En attente » lists devis « En attente » and « À négocier ». « À payer » lists factures « Impayée » and « En attente ». Each row keeps its own status badge.
11. Each Statut choice shows its row count, reflecting lot and search.
12. The choice is kept in the URL (`quick_view`) and survives a reload. Existing links still work: `missing_documents` as in criterion 13; `unpaid_invoices` opens Factures + À payer; `quotes_to_confirm` and `quotes_to_negotiate` open Devis + En attente; `quotes_rejected` opens Devis + Rejetés.

**Documents manquants**

13. It has no button on the page. It is reached from the Dashboard (`?quick_view=missing_documents`); the total strip then says « Documents manquants uniquement » with « Tout afficher ». Choosing a Type, pressing a card or « Tout afficher » leaves it. Lot and search narrow it. While it is on, no card is marked selected.

**Sort, total line, footer, empty states**

14. The « Type » column header sorts devis first or factures first, newest first within each.
15. The total line gives the number of rows, then one sum per group, each named like the filter that selects it: « Devis validés », « Devis en attente » (« À négocier » included), « Devis rejetés » for devis; « Factures payées » or « Factures à payer » when that Statut is chosen, « Factures » otherwise. No sum is ever labelled « Autres devis ». So « Tous » and Devis + « Tous » show one sum per devis status. A sum with no rows is not shown. Devis and factures are **never added together**.
16. The page size control sits at the bottom left of the table and stays visible when there is only one page. It is no longer above the table.
17. When filters leave nothing, the page says « Aucun devis ni facture pour ces filtres. » and offers « Tout afficher », which clears Type, Statut, lot, search and « Documents manquants ». A project with no rows keeps today's message.
18. While loading or after a load failure, cards and total line never show 0 € as if it were a real figure. A failure offers « Réessayer ». Switching project clears lot and search.

**Dashboard**

19. Each of the four Dashboard cards opens « Devis et factures » on the matching choice, by mouse and keyboard. The dashboard capture/export keeps plain cards.
20. The widget « Factures impayées » becomes « Factures à payer »: it counts and lists factures « Impayée » and « En attente », its empty message says « Aucune facture à payer. », and « Voir tout » opens Factures + À payer. A backend test covers both statuses.
21. The widget « Devis à confirmer ou à négocier » is named « Devis en attente », its empty message with it, and its « Voir tout » opens Devis + En attente.

**Visual (checked by a person, at 1280 and 375 px)**

22. On a wide screen the four elements (Type, Statut, search, lot) sit on one line, search and lot select aligned right. When they do not fit, search and lot select move together to a second line; nothing overflows or is clipped. Choosing a Type moves nothing below the filters on a wide screen.
23. On a phone the order is Type, Statut (absent for « Tous »), search, lot, the Type control, search and lot full width; cards are 2 by 2; the page never scrolls sideways; each row's amount and status can be read without scrolling the table sideways.

**Docs and checks**

24. Summary §7 describes the page and Dashboard links, and §8 records the exception of decision 1. §2 of the UI review records the segmented control and the 32px Statut chips. The 32px `xs` button size and its exception, added by the first build, are removed.
25. Typecheck (`tsc --noEmit -p tsconfig.app.json`), lint, build, Vitest and pytest pass, then `/preflight` and qa.

## Project rules touched

- `docs/architecture/batibudget_project_summary.md` §6.3 to §6.7 and §8: the four definitions are unchanged; hidden lots and soft-deleted rows count nowhere.
- `docs/planning/ui_consistency_review_2026-09-19.md` §2: 40px controls, 14px fields; the 32px Statut chips are an approved, deliberately secondary exception.
- `CLAUDE.md`, Team workflow: totals and two areas of the app, so `/feature`.
- `docs/api/errors.md`: no new error.

## Risks

- **Two definitions of each figure.** The page decides which rows belong to a card, separately from the engine. Criteria 3 and 4 should catch a drift.
- **Rounding.** Amounts display in whole euros, so rows added by eye can differ from the total by a few euros.
- **Brief mismatch.** Cards and list load separately, so a change made on another device can show in one before the other.
- **Ambiguous wording.** « En attente » is used for both a devis to confirm and a facture on hold.
- **Hidden lots.** The list endpoint does not filter them. It matches the engine only because a lot with active rows cannot be hidden.

## Decisions

1. §6.6 and §8 say the backend owns financial figures. Exception: the page picks the rows behind each figure and totals the filtered list, provided card amounts come from the backend, the row rules live in one tested module, and §8 records the exception.
2. Cards do not follow the filters; the total line does.
3. What is left to validate is Devis + En attente, « À négocier » included. Rejected devis are excluded.
4. « À payer » is one choice for unpaid and on-hold factures, on the page and on the Dashboard.
5. No Fournisseur or Date filter.
6. Whole euros, like the rest of the app.
