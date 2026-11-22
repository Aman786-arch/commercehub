"use client";
import { useState } from "react";
import { Icon } from "./icon";
import { AtelierSculpture } from "./atelier-sculpture";

export function Hero() {
  const [paused, setPaused] = useState(false);
  return <section className={`hero container luxury-hero ${paused ? "is-paused" : ""}`} aria-labelledby="hero-title">
    <div className="hero-copy">
      <p className="eyebrow"><span className="little-line" /> THE CONSIDERED EDIT · NO. 01</p>
      <h1 id="hero-title">The art of<br /><span>everyday</span><br />living.</h1>
      <p className="hero-description">Objects of quiet distinction.<br />Thoughtfully chosen for a life well lived.</p>
      <div className="hero-actions"><a href="#featured" className="button button-dark">Discover the collection <Icon name="arrow" /></a><a href="#our-edit" className="hero-secondary">Our point of view</a></div>
      <div className="hero-footnote"><span className="hero-edition">01 / 26</span><span>FEWER THINGS.<br />MORE MEANING.</span></div>
    </div>
    <figure className="hero-visual sculpture-stage">
      <AtelierSculpture />
      <span className="hero-image-label">FORM. TEXTURE. BALANCE.</span>
      <figcaption className="sculpture-caption"><span className="sculpture-index">Fig. 01</span><span>A study in quiet luxury<small>Original sculptural composition</small></span></figcaption>
      <button type="button" className="sculpture-motion" onClick={() => setPaused(!paused)} aria-pressed={paused} aria-label={paused ? "Resume sculpture motion" : "Pause sculpture motion"}><span aria-hidden="true">{paused ? "▷" : "Ⅱ"}</span>{paused ? "Play motion" : "Pause motion"}</button>
    </figure>
  </section>;
}
