import type { SavedAddress } from "@/types/order";
import { countries } from "@/lib/orders/policy";

export function CheckoutFields({ contactEmail, addresses, addressId, onAddressChange, disabled, allowSaveAddress = true }: { contactEmail: string; addresses: SavedAddress[]; addressId: string; onAddressChange: (id: string) => void; disabled: boolean; allowSaveAddress?: boolean }) {
  return <fieldset disabled={disabled} className="checkout-fields"><legend>Contact & delivery</legend>
    <label>Contact email<input name="contactEmail" type="email" autoComplete="email" defaultValue={contactEmail} required maxLength={254} /></label>
    <label>Phone number<input name="contactPhone" type="tel" autoComplete="tel" required maxLength={16} pattern="\+[1-9][0-9]{7,14}" aria-describedby="phone-help" /></label><p id="phone-help" className="auth-help">Include + and the country code, without spaces.</p>
    {addresses.length > 0 && <label>Shipping address<select name="addressId" value={addressId} onChange={event => onAddressChange(event.target.value)}><option value="">Enter a new address</option>{addresses.map(address => <option key={address.id} value={address.id}>{address.fullName}, {address.city}, {address.country}</option>)}</select></label>}
    {!addressId && <><label>Recipient name<input name="fullName" autoComplete="shipping name" minLength={2} maxLength={100} required /></label><label>Street address<input name="line1" autoComplete="shipping address-line1" minLength={3} maxLength={200} required /></label><label>Apartment, suite, etc. (optional)<input name="line2" autoComplete="shipping address-line2" maxLength={200} /></label>
      <div className="checkout-field-pair"><label>City<input name="city" autoComplete="shipping address-level2" maxLength={100} required /></label><label>State / region<input name="region" autoComplete="shipping address-level1" maxLength={100} required /></label></div>
      <div className="checkout-field-pair"><label>Postal code<input name="postalCode" autoComplete="shipping postal-code" minLength={3} maxLength={12} required /></label><label>Country<select name="country" autoComplete="shipping country" defaultValue="IN">{Object.entries(countries).map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></label></div>
      {allowSaveAddress && <label className="checkout-checkbox"><input type="checkbox" name="saveAddress" />Save this address to my account</label>}</>}
  </fieldset>;
}
