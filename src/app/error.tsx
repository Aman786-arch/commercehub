"use client";
import Link from "next/link";

export default function PageError({ retry }: { error: unknown; retry: () => void }) {
  return <main className="container commerce-page"><section className="commerce-panel" role="alert"><h1>This page is temporarily unavailable.</h1><p>Please retry shortly. No payment is taken by this portfolio. If a previous request was interrupted, check your account before trying again.</p><button className="button button-dark" onClick={() => retry()}>Try loading again</button><Link className="text-link" href="/">Back to the collection</Link></section></main>;
}
