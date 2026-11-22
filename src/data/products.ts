export const categories = [
  { id: "home", name: "Home & Living", description: "Make yourself at home", image: "/images/home.jpg", alt: "Minimal task lamp against a soft sage wall" },
  { id: "fashion", name: "Style & Essentials", description: "Your everyday, elevated", image: "/images/fashion.jpg", alt: "A woman in contemporary clothing carrying shopping bags" },
  { id: "tech", name: "Tech & Audio", description: "A little more connected", image: "/images/tech.jpg", alt: "Headphones, camera, and mobile devices arranged on a desk" },
  { id: "outdoors", name: "Outdoor & Travel", description: "Take the scenic route", image: "/images/outdoors.jpg", alt: "Evergreen forest beneath a dramatic mountain range" },
] as const;

export type CategoryId = (typeof categories)[number]["id"];
export type CategoryFilter = CategoryId | "all";
export interface Product {
  id: string;
  name: string;
  brand: string;
  category: CategoryId;
  priceMinor: number;
  compareAtPriceMinor?: number;
  image: string;
  imageAlt: string;
  description: string;
  badge?: "Bestseller" | "New arrival" | "On sale";
  colors: readonly string[];
}

// INR price book v1: independently defined list prices in integer paise, not FX conversions.
export const products: readonly Product[] = [
  { id: "audio-01", name: "Studio Wireless Headphones", brand: "FORM AUDIO", category: "tech", priceMinor: 299900, compareAtPriceMinor: 399900, image: "/images/headphones.jpg", imageAlt: "Over-ear wireless headphones with softly padded ear cups", description: "An over-ear silhouette with cushioned ear cups and a clean, understated finish. An everyday companion for your favorite playlists.", badge: "Bestseller", colors: ["#303133", "#c3b6a2", "#d8ddd8"] },
  { id: "home-01", name: "Arc Lounge Chair", brand: "STILL HOUSE", category: "home", priceMinor: 1899900, image: "/images/chair.jpg", imageAlt: "Sculptural upholstered accent chair with a curved back", description: "A sculptural accent for your favorite corner. Soft upholstery and a curved silhouette bring a little ease to slow afternoons.", badge: "New arrival", colors: ["#c7b59a", "#718071", "#55504b"] },
  { id: "travel-01", name: "Everyday Carry Backpack", brand: "ROAM GOODS", category: "outdoors", priceMinor: 249900, image: "/images/bag.jpg", imageAlt: "Everyday backpack with a front pocket and adjustable straps", description: "A practical carryall for commutes, coffee runs, and weekends away, with a spacious main compartment and easy-access front pocket.", colors: ["#b4a183", "#33393a", "#727c67"] },
  { id: "style-01", name: "Everyday Runner", brand: "COMMON GROUND", category: "fashion", priceMinor: 349900, compareAtPriceMinor: 449900, image: "/images/sneakers.jpg", imageAlt: "Red athletic sneaker with a sculpted sole", description: "A bold color, a familiar silhouette, and an easy everyday feel. A fresh addition to your off-duty rotation.", badge: "On sale", colors: ["#b84336", "#ece7db", "#303030"] },
  { id: "home-02", name: "Lowline Lounge Sofa", brand: "STILL HOUSE", category: "home", priceMinor: 4299900, image: "/images/sofa.jpg", imageAlt: "Beige sofa styled with cushions and a green throw beside a vase", description: "A relaxed sofa with clean lines, textured upholstery, and a low, easy profile. A comfortable foundation for an everyday living space.", colors: ["#d3c1aa", "#a5745b"] },
  { id: "style-02", name: "Daybreak Analog Watch", brand: "COMMON GROUND", category: "fashion", priceMinor: 499900, image: "/images/watch.jpg", imageAlt: "Minimal analog wristwatch with a leather strap", description: "A pared-back dial and a classic strap, designed to sit comfortably alongside your everyday essentials.", badge: "New arrival", colors: ["#8d6042", "#353535"] },
  { id: "audio-02", name: "Soundroom Speaker", brand: "FORM AUDIO", category: "tech", priceMinor: 399900, image: "/images/speaker.jpg", imageAlt: "Compact speaker with a textured front grille", description: "A compact speaker with a tactile finish and a shelf-friendly profile. Set the scene for your daily listening ritual.", colors: ["#303030", "#cabba3"] },
  { id: "home-03", name: "Evening Task Lamp", brand: "STILL HOUSE", category: "home", priceMinor: 179900, image: "/images/lamp.jpg", imageAlt: "Dark metal task lamp with an angled shade", description: "A simple lighting accent for desks and reading nooks. Its considered silhouette brings a focused finishing touch to your space.", colors: ["#363a3c", "#4e5b4b"] },
];

export const formatPrice = (value: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(value / 100);

