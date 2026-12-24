"use client";

import { useState } from "react";

interface StampCardClientProps {
  initialSaveUrl: string | null;
  initialError: string | null;
}

export default function StampCardClient({
  initialSaveUrl,
  initialError,
}: StampCardClientProps) {
  const [saveUrl, setSaveUrl] = useState<string | null>(initialSaveUrl);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(initialError);

  async function handleCreateCard() {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/card", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const data = (await response.json()) as {
        saveUrl?: string;
        error?: string;
      };
      if (!response.ok || !data.saveUrl) {
        setError(data.error ?? "Something went wrong. Please try again.");
        return;
      }
      setSaveUrl(data.saveUrl);
    } catch {
      setError("Network error. Please make sure the local server is running.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col items-center gap-6">
      {!saveUrl ? (
        <button
          type="button"
          onClick={handleCreateCard}
          disabled={loading}
          className="cursor-pointer rounded-full bg-[#3e2723] px-8 py-3.5 text-base font-semibold text-white shadow-sm transition hover:bg-[#52352f] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? "Creating your card..." : "Get your stamp card"}
        </button>
      ) : (
        <div className="flex flex-col items-center gap-4">
          <p className="text-sm font-medium text-[#4a372b]">
            Your card is ready! Add it to Google Wallet below.
          </p>
          <a
            href={saveUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Add to Google Wallet"
            className="inline-block rounded-full transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3e2723]"
          >
            <img
              src="/add-to-google-wallet.svg"
              alt="Add to Google Wallet"
              className="h-12 w-auto"
            />
          </a>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="w-full rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-left text-sm text-red-800"
        >
          {error}
        </div>
      )}
    </div>
  );
}
