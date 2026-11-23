import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AccountPanels, AccountOrderList, type AccountOrder } from "./account-panels";

const user = { name: "Offline Customer", email: "offline@example.test", emailVerified: true };
test("account empty and unavailable states remain distinct without invented orders or totals", () => {
  const empty = renderToStaticMarkup(createElement(AccountPanels, { section: "overview", user, addresses: [], orders: [] }));
  assert.match(empty, /Welcome back, Offline/); assert.match(empty, /Your next chapter awaits/);
  assert(!empty.includes("account-order-row")); assert(!empty.includes("role=\"alert\""));
  const unavailable = renderToStaticMarkup(createElement(AccountPanels, { section: "overview", user, addresses: null, orders: null }));
  assert.match(unavailable, /role="alert"/); assert(!unavailable.includes("Your next chapter awaits"));
});
test("historical orders retain their currency, reference, status and existing detail routes", () => {
  const orders: AccountOrder[] = [{ id: "00000000-0000-4000-8000-000000000001", createdAt: "2026-11-01T00:00:00.000Z", status: "PAID", currency: "USD", totalMinor: 12901 }];
  const before = structuredClone(orders);
  const html = renderToStaticMarkup(createElement(AccountOrderList, { orders }));
  assert.match(html, /\$129\.01/); assert.match(html, /account-status-paid/);
  assert(html.includes("/orders/" + orders[0].id)); assert.deepEqual(orders, before);
});
test("profile and address views expose no unsupported editing or security controls", () => {
  const profile = renderToStaticMarkup(createElement(AccountPanels, { section: "profile", user: { ...user, emailVerified: false }, addresses: [], orders: [] }));
  assert.match(profile, /href="\/verify-email"/); assert.match(profile, /Profile editing is not currently available/);
  assert(!profile.includes("<form")); assert(!profile.includes("reset-password"));
  const address = { id: "offline-address", fullName: user.name, line1: "Offline QA only", line2: null, city: "Sample", region: "Sample", postalCode: "000000", country: "IN" };
  const html = renderToStaticMarkup(createElement(AccountPanels, { section: "addresses", user, addresses: [address], orders: [] }));
  assert.match(html, /<address/); assert.match(html, /Offline QA only/); assert(!html.includes(address.id));
});
test("order previews use stored item details and reject external snapshot image hosts", () => {
  const order: AccountOrder = { id: "00000000-0000-4000-8000-000000000001", createdAt: "2026-11-01T00:00:00.000Z", status: "PAID", currency: "INR", totalMinor: 12901, preview: { productName: "Offline item", quantity: 1, imageUrl: "/images/lamp.jpg", imageAlt: "Offline image" } };
  const html = renderToStaticMarkup(createElement(AccountOrderList, { orders: [order] }));
  assert.match(html, /Offline item/); assert.match(html, /alt="Offline image"/);
  const denied = renderToStaticMarkup(createElement(AccountOrderList, { orders: [{ ...order, preview: { ...order.preview!, imageUrl: "https://unapproved.example/image.jpg" } }] }));
  assert(!denied.includes("unapproved.example")); assert(!denied.includes("<img"));
});
