# M6 admin | Manual release check

Open http://localhost:39191 on the computer running the app. Look for the yellow TEST ONLY banner before entering data. Use fictional details only. This session uses an in-memory PostgreSQL-compatible database. Refreshing preserves changes. Restarting the server resets all changes.

For a fresh copy, extract the ZIP, open PowerShell in the folder containing package.json, use Node 22.16+ or 24, run `npm.cmd ci` once and then `npm.cmd run sandbox`. Leave that window open. Stop with Ctrl+C. No Neon credentials or WhatsApp setup required.

Use **test@m6.example** and **Studio-Test-20** for this sandbox only.

## Walkthrough

- [ ] Try an incorrect password once. Confirm access is denied. Sign in correctly and check the 20 fictional members.
- [ ] Search and sort members, change pages, clear filters and try a missing name. Check Tanvi is expired, Vaishnavi cancelled, Nisha overdue, Kavya partially paid and Aarohi unpaid.
- [ ] Inspect the five plans and three offers. Confirm prices with the owner before release.
- [ ] Register a fictional member. Try missing fields and an overpayment of ₹2,000 on the ₹1,499 monthly plan without an offer. Correct the inputs, pay ₹500 and verify ₹999 remains. Check the ID, joining date, start and expiry dates, age, address, phone, WhatsApp and consent. Edit and reload.
- [ ] Collect ₹999 and check the balance is zero. Check the payment history, receipt and report totals for today. Refund the bill and verify the ledger and net collections. Void Aarohi’s unpaid bill. Neither action should leave money due. Cancel membership separately to end access.
- [ ] Before renewing, check Ananya, Priya and Meera expire in 1, 3 and 7 days respectively. Check reminder previews. No messages should be sent. Renew Ananya early. Check dates and history, then confirm the old expiry disappears from upcoming renewals.
- [ ] Create and edit a test plan and offer. Check the discount on a new registration. Disable the plan and check it cannot be selected for renewal. Change a studio setting and refresh to verify persistence.
- [ ] Filter reports by date and check joins, departures and collections against member and transaction history. Save the directory, profile, receipt, payment history and report as PDFs. Open them and check rupee symbols, totals, dates and page breaks.
- [ ] Check navigation, forms and tables at phone, tablet and laptop widths. Use keyboard navigation. Sign out, go back and reload. Confirm private data stays inaccessible.

Record the browser, test step, expected result and observed result for any failure. Run `npm.cmd test`, `node browser-check.js` and `npm.cmd run acceptance` for automated checks with Edge installed. Before release, separately verify staging login, database persistence and logout over HTTPS. Keep WhatsApp disabled until a dedicated sender, approved template and consenting test recipient are ready.
