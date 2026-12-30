import type { APIRoute } from "astro";
import { GET as serveAsset } from "../aiaa/assets/[...path]";

export const prerender = false;

export const GET: APIRoute = (context) =>
  serveAsset({ ...context, params: { path: "paper.pdf" } });
