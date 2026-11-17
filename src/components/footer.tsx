import { Brand } from "./brand";
import { Icon } from "./icon";

export function Footer({ onInfo, currencies }: { onInfo: (title: string) => void; currencies: string[] }) {
  return <footer className="site-footer" id="about"><div className="container footer-top">
    <div className="footer-brand"><Brand light /><p>A considered collection.<br />A more inspired everyday.</p><span className="footer-small">An independent spirit. A world of possibility.</span></div>
    <div className="footer-column"><h2>Explore</h2><a href="#categories">Shop by category</a><a href="#featured">The collection</a><a href="#our-edit">Our point of view</a></div>
    <div className="footer-column"><h2>A little help</h2><button onClick={() => onInfo("Shipping & returns")}>Shipping & returns</button><button onClick={() => onInfo("Frequently asked questions")}>FAQs</button><button onClick={() => onInfo("Contact CommerceHub")}>Contact us</button></div>
    <div className="footer-note"><span className="eyebrow">GOOD THINGS START HERE</span><p>Find something<br />that feels like you.</p><a href="#featured">Meet your next favorite <Icon name="arrow" /></a></div>
  </div><div className="container footer-bottom"><p>© 2026 CommerceHub. A demo storefront.</p><div><button onClick={() => onInfo("Privacy")}>Privacy</button><button onClick={() => onInfo("Terms")}>Terms</button><span>{currencies.join(" · ") || "CommerceHub"}</span></div></div></footer>;
}
