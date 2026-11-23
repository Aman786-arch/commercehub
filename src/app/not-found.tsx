import Link from "next/link";
import { Brand } from "@/components/brand";
export default function NotFound() { return <main className="container commerce-page"><Brand /><section className="commerce-panel"><p className="eyebrow">COMMERCEHUB</p><h1>This page is no longer available.</h1><p>The product may have been unpublished, or the address may have changed.</p><Link className="button button-dark" href="/">Explore the collection</Link></section></main>; }
