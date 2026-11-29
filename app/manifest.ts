import type { MetadataRoute } from "next";

export const dynamic = "force-dynamic";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Flip Manager — MetrON",
    short_name: "Flip Manager",
    description: "Flip Manager · MetrON — Nieruchomości i Inwestycje",
    id: "/investments",
    start_url: "/investments",
    scope: "/",
    display: "standalone",
    background_color: "#0D0F12",
    theme_color: "#0D0F12",
    icons: [
      { src: "/icons/flip-manager-192.png?v=fm-20261129-2", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/flip-manager-512.png?v=fm-20261129-2", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/flip-manager-maskable-512.png?v=fm-20261129-2", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
