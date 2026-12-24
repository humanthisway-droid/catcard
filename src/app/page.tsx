import { cookies } from "next/headers";
import StampCardClient from "@/components/StampCardClient";
import { ConfigError } from "@/lib/env";
import {
  CARD_COOKIE_NAME,
  WalletApiError,
  createOrGetCustomerCard,
  isValidCardUuid,
} from "@/lib/wallet";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const cookieStore = await cookies();
  const existingCardUuid = cookieStore.get(CARD_COOKIE_NAME)?.value ?? "";

  let initialSaveUrl: string | null = null;
  let initialError: string | null = null;

  if (isValidCardUuid(existingCardUuid)) {
    try {
      const result = await createOrGetCustomerCard(existingCardUuid);
      initialSaveUrl = result.saveUrl;
    } catch (error) {
      if (error instanceof ConfigError || error instanceof WalletApiError) {
        initialError = error.message;
      } else {
        initialError =
          "Could not load your existing Google Wallet card. Please check your .env.local settings.";
      }
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-12">
      <section className="w-full max-w-md rounded-3xl border border-[#e6dbd0] bg-white p-8 text-center shadow-sm">
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#3e2723] text-2xl text-white">
          ☕
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-[#2b1d14]">
          Demo Cafe
        </h1>
        <p className="mt-2 mb-8 text-sm text-[#6b5344]">
          Collect 10 stamps in Google Wallet and enjoy 1 free coffee.
        </p>

        <StampCardClient
          initialSaveUrl={initialSaveUrl}
          initialError={initialError}
        />
      </section>
    </main>
  );
}
