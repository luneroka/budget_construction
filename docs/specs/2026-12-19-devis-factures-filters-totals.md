# Spec: « Devis et factures » shows what is inside each Dashboard amount

Approved by Yoann on 2026-12-19. One concern, not split.

## Goal

A non-expert user can open « Devis et factures », press « Coût prévu », « Facturé », « Payé » or « À payer », and see exactly the devis and factures behind that amount. The same page answers "what is left to validate". There is no quotes-vs-invoices comparison here; that stays on the Lots page.

## What exists today (inferred from code; no dev data was queried)

- **Dashboard cards:** four, all for the selected project only, all TTC. Soft-deleted rows and hidden lots are excluded (`financial_engine.py`).

| Card | Devis and factures behind it |
|---|---|
| Coût prévu | devis with status `validated` |
| Facturé | all factures |
| Payé | factures `paid` |
| À payer | factures `unpaid` and `on_hold` |

- **All four break down into a list of documents.** No forecast or lot budget feeds Coût prévu (spec `2026-12-18`). A soft-deleted supplier's rows stay counted. A project's « archived » status does not change the calculation.
- **Page:** pills « Toutes », « Factures impayées », « Devis à négocier », « Devis en attente », « Documents manquants »; a lot select; search; sort on Date, Lot, Montant and Statut. There is no total.
- **Hidden filters:** Type, Fournisseur and Date selects are coded but switched off since 2026-09-16 (commit `212d952`).
- **« Factures impayées » is not « À payer »:** it leaves out `on_hold` factures.
- **No backend change is needed:** the list endpoint returns every row of the project, and pagination is done in the browser. Totals must be computed over all filtered rows, not the current page.

## Proposed screen

1. **Four amount cards** under the page title, with the Dashboard's labels and amounts. Each is a button that filters the list, with a one-line explanation:
   - Coût prévu: « Devis validés »
   - Facturé: « Toutes les factures »
   - Payé: « Factures payées »
   - À payer: « Factures impayées ou en attente »
2. **Six compact pills** (32px high, 14px text): « Tous », « Tous les devis », « Toutes les factures », « Devis en attente », « Factures impayées », « Documents manquants ».
3. **Toolbar:** lot select (unchanged) and search.
4. **Total line** above the table, for what is listed.

## Out of scope

- Any per-lot or per-supplier quotes-vs-invoices comparison, overrun signal or progress bar.
- A Type select. Fournisseur and Date filters (they stay hidden), a Statut select, multi-select, saved filters.
- Backend, API, migration, engine formulas, statuses and the CSV export.
- The Lots, lot and supplier pages, including the supplier's « Devis et factures » tab.
- Dashboard charts.

## Acceptance criteria

**Reconciliation**

1. The four cards show the same label and value as the Dashboard's, from the same backend figures, not from a sum made by the page.
2. For each card, the rows it lists (all pages) are exactly those in the table above, and their TTC sum equals the card to the cent.
3. A backend test compares the transaction list with the dashboard figures on one project containing every quote and invoice status, a soft-deleted devis and facture, a factures-only lot, a row without supplier, a soft-deleted supplier and a second project. All four match.
4. A frontend unit test on the same cases checks which rows each view keeps and each sum, with no floating-point drift.
5. After creating, editing or deleting a devis or facture, the cards, list and total line update without a reload.

**Cards and views**

6. Pressing a card clears lot and search, marks the card as selected and lists its rows. Pressing it again returns to « Tous ».
7. Card amounts never change with filters. Lot and search can narrow a selected card's list; only the total line follows.
8. One view is selected at a time. « Facturé » and « Toutes les factures » are the same view, so selecting either marks both.
9. The pills are, in this order: « Tous », « Tous les devis », « Toutes les factures », « Devis en attente », « Factures impayées », « Documents manquants ». There is no Type select.
10. « Tous les devis » lists every devis whatever its status, rejected included. « Toutes les factures » lists every facture whatever its status.
11. « Devis en attente » lists devis « En attente » and « À négocier », not « Rejeté » or « Validé ». « Devis à négocier » is merged into it, so there is one devis pill for both statuses, and its unfiltered count equals the Dashboard widget « Devis en attente ».
12. Pill counts reflect the lot and search filters. Pressing a pill keeps both.
13. The view is kept in the URL (`quick_view`) and survives a reload, the two new pills included. Existing links still work: `unpaid_invoices` and `missing_documents` as today, `quotes_to_confirm` and `quotes_to_negotiate` open « Devis en attente ».

**Sort, total line, empty states**

14. The « Type » column header sorts devis first or factures first, newest first within each.
15. The total line gives the number of rows and separate sums for « Devis validés », « Autres devis » (rejected ones included) and « Factures ». A sum with no rows is not shown. Devis and factures are **never added together**.
16. When filters leave nothing, the page says « Aucun devis ni facture pour ces filtres. » and offers « Tout afficher », which clears view, lot and search. A project with no rows keeps today's message.
17. While loading or after a load failure, cards and total line never show 0 € as if it were a real figure. A failure offers « Réessayer ».
18. Switching project clears lot and search.

**Dashboard**

19. Each of the four Dashboard cards opens « Devis et factures » on the matching view, by mouse and keyboard. The dashboard capture/export looks unchanged.
20. The widget « Devis à confirmer ou à négocier » is renamed « Devis en attente », its empty message with it, and gets « Voir tout », opening the « Devis en attente » view. No screen still uses « Devis à confirmer ou à négocier » or « Devis à négocier » as a title or view name; the status « À négocier » itself stays.

**Visual (checked by a person, at 1280 and 375 px)**

21. Cards sit 4 in a row on desktop and 2 by 2 on a phone. Pills wrap. The page never scrolls sideways. Fields stay 40px; the six pills are 32px high with 14px text, smaller than the default button, through a size the Button component owns rather than a height set at the call site.
22. On a phone, each row's amount and status can be read without scrolling the table sideways.

**Docs and checks**

23. Summary §7 (Transaction workspace and Financial dashboard) describes the new page and links, and §8 records the exception of decision 1. §2 of the UI review records that these pills are 32px, an exception to « filter chips are the default 40px Button ».
24. Typecheck (`tsc --noEmit -p tsconfig.app.json`), lint, build, Vitest and pytest pass, then `/preflight` and qa.

## Project rules touched

- `docs/architecture/batibudget_project_summary.md` §6.3 to §6.7 and §8: the four definitions are unchanged; hidden lots and soft-deleted rows count nowhere.
- `docs/planning/ui_consistency_review_2026-09-19.md` §2: 40px fields, same height in a row, 14px fields; the compact pills are an approved exception to the 40px chips.
- `CLAUDE.md`, Team workflow: totals and two areas of the app, so `/feature`.
- `docs/api/errors.md`: no new error.

## Risks

- **Two definitions of each figure.** The page decides which rows belong to a card, separately from the engine. Criteria 3 and 4 should catch a drift.
- **Rounding.** Amounts display in whole euros, so rows added by eye can differ from the total by a few euros.
- **Brief mismatch.** Cards and list load separately, so a change made on another device can show in one before the other.
- **Two similar unpaid views.** « Factures impayées » and « À payer » differ whenever a facture is « En attente ».
- **Ambiguous wording.** « En attente » is used for both a devis to confirm and a facture on hold.
- **Hidden lots.** The list endpoint does not filter them. It matches the engine only because a lot with active rows cannot be hidden.
- **Six pills on a phone** take about three lines above the list.

## Decisions

1. §6.6 and §8 say the backend owns financial figures. Exception: the page picks the rows behind each figure and totals the filtered list, provided card amounts come from the backend, the row rules live in one tested module, and §8 records the exception.
2. Cards do not follow the filters; the total line does.
3. « Devis en attente » (what is left to validate) means devis « En attente » plus « À négocier ». Rejected devis are excluded.
4. The « Factures impayées » pill stays next to the « À payer » card.
5. No Fournisseur or Date filter.
6. The Dashboard links are included.
7. Whole euros, like the rest of the app.
8. The phone row layout is included.
9. The quick view pills are smaller than the app's other filter chips (32px). Other pages keep theirs.
