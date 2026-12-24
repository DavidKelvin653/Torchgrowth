# Orders, stock and answering customers (stage 5)

Built and tested with simulated data. No real shop has used it yet, so the stage's Yes tests are **not passed**.

## Orders
- An order is a quote the customer confirms, then an invoice they pay, plus an address and the stock it uses (`src/orders/orders.ts`, tables `open_orders`, `open_order_items`).
- Status: new, confirmed, paid, ready, delivered, cancelled. `docChanged` follows the quote or invoice inside the same transaction, whoever changed it. Lock order is always document, order, numbering, stock.
- `commerce_orders` still gets one sale, only once the invoice is fully paid (`syncOrder`).
- A summary that was edited after sending cannot be confirmed until it is sent again.
- An order made from a simulated chat is always a practice order. Practice orders never move stock or count as sales.
- Goods that were delivered are not put back in stock because of a refund. A person adds them when they are back.
- Counter sales (`/orders/sell`): an editor sells at the saved price; only a manager changes the price or gives a discount. Sending the same sale twice records it once.

## Stock
- One row per option in `product_variants`: `on_hand` is what is in the shop, `reserved` what is promised, and the difference can be sold.
- Every change goes through `move()` in `src/orders/stock.ts`, which writes one line in `stock_movements`. A database trigger blocks changes to that history.
- Reserving checks and changes in one statement, so the last item cannot be promised twice.
- Reorder suggestions use the pace of the last 30 days and need at least 3 sales.
- Sales from a connected online store do not reduce this stock: they do not name an option.

## Agents
Read: `stock_levels`, `stock_to_reorder`, `sales_by_item`, `orders_list`. Draft: `order_draft` (Commerce only, saved prices only). No agent confirms an order, changes a quantity or price, sells at the counter or marks anything paid.
