import { NextRequest, NextResponse } from "next/server";
import { bulkImportPreviewSchema } from "@home-digital/validation";
import { previewInventoryImport, commitInventoryImport } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request, "inventory:write", true);
    const body = await request.json();
    const commit = Boolean(body?.commit);
    const parsed = bulkImportPreviewSchema.parse(body);

    if (commit) {
      const result = await commitInventoryImport(parsed, { id: admin.id, label: admin.email });
      return NextResponse.json(result, { status: 201 });
    }

    const preview = await previewInventoryImport(parsed);
    return NextResponse.json(preview);
  } catch (err) {
    return handleApiError(err);
  }
}
