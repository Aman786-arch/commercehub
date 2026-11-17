import Link from "next/link";

export function Brand({ light = false }: { light?: boolean }) {
  return <Link href="/" className={`brand ${light ? "brand-light" : ""}`} aria-label="CommerceHub home"><span className="brand-mark" aria-hidden="true"><span /><span /><span /><span /></span><span>commerce<span className="brand-hub">hub</span><span className="brand-dot">.</span></span></Link>;
}
