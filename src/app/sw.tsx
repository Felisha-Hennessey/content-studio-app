"use client";
import { useEffect } from "react";
import { registerSW } from "@/lib/pwa";

/** Registers the service worker so the app can be installed and receive shared photos. */
export default function SW() {
  useEffect(() => { registerSW(); }, []);
  return null;
}
