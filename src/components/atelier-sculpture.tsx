"use client";

import { useId } from "react";

/** Original vector artwork: studio lighting and materials, without a WebGL runtime. */
export function AtelierSculpture() {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const ref = (name: string) => `url(#${id}-${name})`;
  return <svg className="atelier-sculpture" viewBox="0 0 620 660" fill="none" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id={`${id}-wall`} x1="80" y1="0" x2="570" y2="660" gradientUnits="userSpaceOnUse"><stop stopColor="#f2eadc" /><stop offset=".55" stopColor="#e5d9c7" /><stop offset="1" stopColor="#c9b89e" /></linearGradient>
      <radialGradient id={`${id}-light`} cx="0" cy="0" r="1" gradientTransform="translate(150 100) rotate(46) scale(560 410)" gradientUnits="userSpaceOnUse"><stop stopColor="#fffdf5" stopOpacity=".85" /><stop offset="1" stopColor="#fffdf5" stopOpacity="0" /></radialGradient>
      <linearGradient id={`${id}-stone`} x1="185" y1="430" x2="460" y2="550" gradientUnits="userSpaceOnUse"><stop stopColor="#e0cfb4" /><stop offset=".33" stopColor="#f1e3cd" /><stop offset=".72" stopColor="#c1ab8b" /><stop offset="1" stopColor="#9b8468" /></linearGradient>
      <linearGradient id={`${id}-top`} x1="150" y1="390" x2="460" y2="480" gradientUnits="userSpaceOnUse"><stop stopColor="#faf1df" /><stop offset="1" stopColor="#d7c4a7" /></linearGradient>
      <linearGradient id={`${id}-bronze`} x1="210" y1="180" x2="420" y2="355" gradientUnits="userSpaceOnUse"><stop stopColor="#4b3728" /><stop offset=".18" stopColor="#907249" /><stop offset=".39" stopColor="#e8ce96" /><stop offset=".52" stopColor="#f5e5bd" /><stop offset=".63" stopColor="#a3824e" /><stop offset=".83" stopColor="#4f3827" /><stop offset="1" stopColor="#b89a67" /></linearGradient>
      <linearGradient id={`${id}-inner`} x1="225" y1="160" x2="360" y2="390" gradientUnits="userSpaceOnUse"><stop stopColor="#d2b77d" /><stop offset=".3" stopColor="#685037" /><stop offset=".7" stopColor="#392b23" /><stop offset="1" stopColor="#cdb17b" /></linearGradient>
      <radialGradient id={`${id}-orb`} cx="0" cy="0" r="1" gradientTransform="translate(416 205) rotate(55) scale(83)" gradientUnits="userSpaceOnUse"><stop stopColor="#fff8eb" /><stop offset=".5" stopColor="#d4b98f" /><stop offset=".86" stopColor="#967657" /><stop offset="1" stopColor="#70553e" /></radialGradient>
      <radialGradient id={`${id}-espresso`} cx="0" cy="0" r="1" gradientTransform="translate(149 392) rotate(48) scale(103)" gradientUnits="userSpaceOnUse"><stop stopColor="#6f5948" /><stop offset=".6" stopColor="#352922" /><stop offset="1" stopColor="#201a17" /></radialGradient>
      <filter id={`${id}-shadow`} x="-60%" y="-150%" width="220%" height="400%"><feGaussianBlur stdDeviation="14" /></filter>
      <filter id={`${id}-soft`} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="5" /></filter>
      <pattern id={`${id}-grain`} width="57" height="29" patternUnits="userSpaceOnUse"><path d="M0 5h21m8 12h24M7 25h9m30-23h6" stroke="#917654" strokeOpacity=".17" strokeWidth=".7" /></pattern>
      <clipPath id={`${id}-plinth`}><path d="M172 439h278v95c0 28-62 51-139 51s-139-23-139-51v-95Z" /></clipPath>
    </defs>
    <path fill={ref("wall")} d="M0 0h620v660H0z" />
    <path fill={ref("light")} d="M0 0h620v660H0z" />
    <path d="M0 455 620 355M429 0v660" stroke="#b5a184" strokeOpacity=".21" />
    <path d="m0 0 257 0-91 660H0V0Z" fill="#fffdf2" opacity=".22" />
    <ellipse cx="333" cy="573" rx="184" ry="27" fill="#66513c" opacity=".25" filter={ref("shadow")} />
    <ellipse cx="310" cy="548" rx="124" ry="21" fill="#604c38" opacity=".27" filter={ref("soft")} />
    <path d="M172 439h278v95c0 28-62 51-139 51s-139-23-139-51v-95Z" fill={ref("stone")} />
    <g clipPath={ref("plinth")}><path d="M170 438h281v148H170z" fill={ref("grain")} /><path d="m163 487 291 22m-289 7 291 11m-280 21 280 10" stroke="#8b7356" strokeOpacity=".13" /><path d="M185 439v94c0 22 55 41 126 43" stroke="#fff9ec" strokeOpacity=".3" /></g>
    <ellipse cx="311" cy="439" rx="139" ry="49" fill={ref("top")} stroke="#eee0c7" strokeWidth="1.5" />
    <ellipse cx="311" cy="439" rx="136" ry="47" fill={ref("grain")} />
    <ellipse className="sculpture-shadow" cx="314" cy="431" rx="79" ry="20" fill="#56412b" opacity=".28" filter={ref("shadow")} />
    <g className="sculpture-object">
      <g transform="rotate(-27 310 280)">
        <ellipse cx="318" cy="287" rx="89" ry="132" stroke="#61482f" strokeWidth="56" />
        <ellipse cx="310" cy="276" rx="89" ry="132" stroke={ref("bronze")} strokeWidth="54" />
        <ellipse cx="310" cy="276" rx="64" ry="106" stroke={ref("inner")} strokeWidth="5" />
        <path d="M271 137c-37 17-56 67-51 116" stroke="#fff1cb" strokeOpacity=".66" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M339 399c35-23 57-71 48-115" stroke="#e5c892" strokeOpacity=".35" strokeWidth="1.5" strokeLinecap="round" />
      </g>
      <circle cx="431" cy="224" r="43" fill={ref("orb")} />
      <circle cx="417" cy="208" r="10" fill="#fff9e9" opacity=".23" filter={ref("soft")} />
    </g>
    <ellipse cx="148" cy="486" rx="60" ry="14" fill="#65503b" opacity=".2" filter={ref("soft")} />
    <circle cx="150" cy="433" r="53" fill={ref("espresso")} />
    <path d="M104 410c8-18 22-26 39-27" stroke="#a0876d" strokeOpacity=".23" strokeWidth="1.5" strokeLinecap="round" />
  </svg>;
}
