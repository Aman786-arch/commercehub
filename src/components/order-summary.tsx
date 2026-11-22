import Image from "next/image";
import { formatPrice } from "@/lib/catalog";
import type { CheckoutQuote } from "@/types/order";

export function OrderTotals({ quote }: { quote: CheckoutQuote }) {
  return <dl className="order-totals"><div><dt>Items</dt><dd>{formatPrice(quote.subtotalMinor, quote.currency)}</dd></div><div><dt>Shipping (preview)</dt><dd>{formatPrice(quote.shippingMinor, quote.currency)}</dd></div><div><dt>Tax (preview)</dt><dd>{formatPrice(quote.taxMinor, quote.currency)}</dd></div><div className="order-total"><dt>Total ({quote.currency})</dt><dd>{formatPrice(quote.totalMinor, quote.currency)}</dd></div></dl>;
}
export function OrderSummary({ quote }: { quote: CheckoutQuote }) {
  return <aside className="commerce-panel checkout-summary" aria-label="Order summary"><h2>Your good finds.</h2><div className="order-lines">{quote.items.map(item => <article className="order-line" key={item.variantId}><Image src={item.imageUrl} alt={item.imageAlt} width={64} height={72} /><div><h3>{item.productName}</h3><p>{item.variantName} · {item.sku}</p><p>Quantity {item.quantity}</p></div><strong>{formatPrice(item.lineTotalMinor, item.currency)}</strong></article>)}</div><OrderTotals quote={quote} /><p className="auth-help">Shipping and tax use a zero-cost preview policy. Delivery rates, tax calculation and payments must be configured before launch. Creating this order does not purchase or ship anything.</p></aside>;
}
