import { NextResponse } from "next/server";
import { getSystemHealth } from "@home-digital/core";

export async function GET() {
  const health = await getSystemHealth();
  return NextResponse.json(
    {
      status: health.status,
      timestampUtc: health.timestampUtc,
      database: health.database.connected ? "up" : "down",
    },
    { status: health.database.connected ? 200 : 503 }
  );
}
