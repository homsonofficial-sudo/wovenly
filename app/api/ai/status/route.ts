import { NextResponse } from "next/server";
import { isNvidiaConfigured, nvidiaModel } from "@/lib/ai/nvidia";

export const dynamic = "force-dynamic";

/**
 * Reports which AI providers are configured (booleans + model names only,
 * never keys) so setup can be verified without burning quota.
 */
export async function GET() {
  return NextResponse.json({
    gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
    geminiModel: process.env.GEMINI_MODEL?.trim() || "gemini-3.8-flash",
    nvidia: isNvidiaConfigured(process.env),
    nvidiaModel: nvidiaModel(process.env),
    openrouter: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
  });
}
