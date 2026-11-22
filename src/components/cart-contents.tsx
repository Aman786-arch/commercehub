"use client";
import Image from "next/image";
import Link from "next/link";
import { useCart } from "./cart-provider";
import { Icon } from "./icon";
import { formatPrice } from "@/lib/catalog";

export function CartContents({ onContinue }: { onContinue?: () => void }) {
  const { cart, busy, ready, error, notice, signedIn, refresh, mutate } = useCart();
  return <div className="cart-content" aria-busy={busy}>
    <p className="auth-help">{signedIn ? "Your bag is saved securely to your account, across visits and devices." : "Your guest bag is saved on this browser. Sign in to bring it into your account."}</p>
    {!ready && <p role="status" className="cart-loading">Getting your good finds ready...</p>}
    {error && <div role="alert" className="cart-feedback auth-error"><p>{error}</p><button type="button" className="text-link" disabled={busy} onClick={() => void refresh()}>Retry loading your bag</button></div>}
    {notice && <p role="status" className="cart-feedback auth-success">{notice}</p>}
    {!!cart.items.length && <>
      <div className="cart-items">{cart.items.map(line => <article className="cart-item" key={line.variantId} data-cart-variant={line.variantId}>
        <div className="cart-image"><Image src={line.image} alt={line.imageAlt} fill sizes="88px" /></div>
        <div className="cart-item-info"><h3>{line.name}</h3>
          {line.sku && <p className="cart-sku">{line.variantName} · {line.sku}</p>}
          {line.status !== "unavailable" && <p>{formatPrice(line.priceMinor, line.currency)} each</p>}
          {line.status !== "available" && <p className="cart-stock" role="status">{line.status === "unavailable" ? "This item is no longer available." : line.status === "out-of-stock" ? "Currently out of stock. You can remove it or check back later." : `Only ${line.stock} available. Reduce the quantity to match current stock.`}</p>}
          <div className="quantity-control">
            <button type="button" disabled={busy || line.quantity <= 1 || !line.stock} onClick={() => void mutate({ type: "set", variantId: line.variantId, quantity: line.quantity - 1 })} aria-label={`Decrease quantity of ${line.name}`}><Icon name="minus" width="14" height="14" /></button>
            <label className="sr-only" htmlFor={`quantity-${line.variantId}`}>Quantity of {line.name}</label>
            <input key={line.quantity} id={`quantity-${line.variantId}`} className="cart-quantity-input" type="number" min={1} max={99} defaultValue={line.quantity} disabled={busy || !line.stock} onBlur={async event => {
              const input = event.currentTarget;
              const quantity = Number(input.value);
              if (Number.isInteger(quantity) && quantity >= 1 && quantity <= 99 && quantity !== line.quantity) await mutate({ type: "set", variantId: line.variantId, quantity });
              // A changed canonical quantity remounts this input. Restore the
              // old value on errors or when stock clamping leaves it unchanged.
              input.value = String(line.quantity);
            }} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }} />
            <button type="button" disabled={busy || line.quantity >= line.stock} onClick={() => void mutate({ type: "set", variantId: line.variantId, quantity: line.quantity + 1 })} aria-label={`Increase quantity of ${line.name}`}><Icon name="plus" width="14" height="14" /></button>
          </div>
        </div>
        <button type="button" className="icon-button remove-item" disabled={busy} onClick={() => void mutate({ type: "remove", variantId: line.variantId })} aria-label={`Remove ${line.name} from bag`}><Icon name="close" width="16" height="16" /></button>
      </article>)}</div>
      {cart.totals.map(total => <div className="cart-subtotal" key={total.currency}><span>Available subtotal ({total.currency})</span><strong>{formatPrice(total.minor, total.currency)}</strong></div>)}
      <p className="cart-disclaimer">Totals use current INR prices and available quantities. Legacy non-INR items must be removed; they are never converted. Stock is not reserved. Checkout can prepare a pending order; payments and fulfillment are not enabled.</p>
      {!busy && !error && cart.items.every(item => item.status === "available") && <Link className="button button-dark w-full" href={signedIn ? "/checkout" : "/login"}>{signedIn ? "Review checkout" : "Sign in to review checkout"}</Link>}
    </>}
    {ready && !cart.items.length && !error && <div className="empty-state"><Icon name="bag" width="36" height="36" /><h3>Good things are waiting.</h3><p>Your bag is empty. Find a little something for your everyday.</p></div>}
    {onContinue ? <><button className="continue-link" onClick={onContinue}>Continue exploring</button><Link className="continue-link" href="/cart">Open full bag</Link></> : <Link className="continue-link" href="/">Back to the collection</Link>}
  </div>;
}
