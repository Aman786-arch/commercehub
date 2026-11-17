import Image from "next/image";
import { Icon } from "./icon";

export function Hero() {
  return <section className="hero container" aria-labelledby="hero-title">
    <div className="hero-copy"><p className="eyebrow"><span className="tiny-dot" /> THE EVERYDAY, REIMAGINED</p><h1 id="hero-title">Good things.<br />For <span>your</span><br />everyday.</h1><p className="hero-description">Thoughtfully chosen finds for the way you live.<br className="hidden sm:block" /> A little style, a little comfort, a lot to love.</p><a href="#featured" className="button button-dark">Explore the collection <Icon name="arrow" /></a><div className="hero-footnote"><span className="little-line" /> LESS SCROLLING. MORE DISCOVERING.</div></div>
    <div className="hero-visual"><Image src="/images/hero.jpg" alt="Warm, light-filled living room with natural textures, a soft sofa, and considered decor" fill sizes="(max-width: 700px) 100vw, 58vw" preload className="hero-photo" /><span className="hero-image-label">THE ART OF EVERYDAY LIVING</span><a className="hero-caption" href="#categories"><span><span className="eyebrow">A SPACE TO SLOW DOWN</span><strong>Make room for the good.</strong></span><span className="round-arrow"><Icon name="arrow" /></span></a><span className="image-counter">01 <span>/ 01</span></span></div>
  </section>;
}
