# Repair Service Workflow

Adds a customer-acceptance workflow, estimated/actual time tracking, and
Confirm/Finalize review wizards to the repair order Services tab.

- `repair.service` gains `accepted`, `estimated_time`, and `actual_time` (summed from
  linked `account.analytic.line` time logs).
- `product_uom_qty` on the Services tab is relabeled "Invoiced".
- The button beside each service's description opens it in a large editor, in a dialog
  over the repair order. It is plain text with line breaks, as the quotation and invoice
  print it. On a finished or cancelled repair it opens to read.
- Clicking "Confirm Repair" opens a wizard to review/adjust service acceptance, see the
  assigned technician, and add parts from the catalog or a purchase order before the
  order is actually confirmed.
- Clicking "End Repair" opens a wizard confirming the final billable parts and accepted
  services before the order is actually finalized.
- **Create Invoice** on the repair order creates its sales order and confirms it at
  once, without a quotation to send or confirm by hand. On an order that has an open
  quotation it confirms that one. **Create Quotation** still makes a quotation. It makes
  no accounting invoice: that is made from the sales order, as before.
- A service product created from a service line is sold by the hour, like the hours it
  is billed for.
- Unaccepted services are archived (not billed) once a quotation is created from the
  repair order.

Depends on `repair_service_so_sync`, `repair_timesheet_time_control`,
`repair_purchase_order_parts`, and `shop_scheduling`.
