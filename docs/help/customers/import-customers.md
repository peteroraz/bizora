---
id: customers-import
title: Import customers from a spreadsheet
short: "Have a list of customers in a spreadsheet? In Customers, tap Import, choose the CSV file, check the rows, and tap Import valid rows."
module: customers
roles: [OWNER, ADMINISTRATOR, MANAGER, SALES]
screens: [/app/customers/import]
asks:
  - I have my customers in excel
  - import customer list
  - add many customers at once
  - csv for customers
related: [customers-add-and-find]
---
Add many customers at once from a spreadsheet.

## Steps

1. In Excel or Google Sheets, make columns: **name**, **phone**, **email** and **notes**. Save the file as CSV.
2. Open **Customers** and tap **Import**.
3. Choose the file under **CSV file** and tap **Preview**.
4. Each row shows **Will add**, **Will update** or **Needs a fix**. Fix those rows in your file if needed.
5. Tap **Import valid rows**.

## Good to know

- Phone numbers are read for your country. A row whose phone matches a saved customer updates that customer.
- **"This phone is already used in another shop":** that customer belongs to another of your shops.
