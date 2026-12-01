import ClaimPortalClient from "@/components/claim/ClaimPortalClient";

export const dynamic = "force-dynamic";

export default async function CustomerClaimPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <ClaimPortalClient rawToken={decodeURIComponent(token)} />;
}
