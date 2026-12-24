"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Html5Qrcode } from "html5-qrcode";

const SCANNER_ELEMENT_ID = "demo-cafe-qr-reader";
const MAX_STAMPS = 10;

interface CardState {
  objectId: string;
  stamps: number;
  lastVisit: string;
}

interface StaffClientProps {
  initiallyAuthenticated: boolean;
}

export default function StaffClient({
  initiallyAuthenticated,
}: StaffClientProps) {
  const [authenticated, setAuthenticated] = useState(initiallyAuthenticated);
  const [pin, setPin] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);

  const [scanning, setScanning] = useState(false);
  const [startingScanner, setStartingScanner] = useState(false);
  const [loadingCard, setLoadingCard] = useState(false);
  const [acting, setActing] = useState(false);

  const [card, setCard] = useState<CardState | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const scanLockedRef = useRef(false);

  const stopScanner = useCallback(async () => {
    const instance = scannerRef.current;
    scannerRef.current = null;
    if (instance) {
      try {
        if (instance.isScanning) {
          await instance.stop();
        }
      } catch {
        // Ignore stop errors if the camera stream already closed.
      }
      try {
        instance.clear();
      } catch {
        // Ignore clear errors.
      }
    }
    setScanning(false);
    setStartingScanner(false);
  }, []);

  useEffect(() => {
    return () => {
      void stopScanner();
    };
  }, [stopScanner]);

  function clearFeedback() {
    setSuccessMessage(null);
    setErrorMessage(null);
  }

  function handleUnauthorized(message?: string) {
    void stopScanner();
    setAuthenticated(false);
    setCard(null);
    setPin("");
    setSuccessMessage(null);
    setErrorMessage(message ?? "Session expired. Please log in again.");
  }

  const fetchScannedCard = useCallback(
    async (objectId: string) => {
      setLoadingCard(true);
      clearFeedback();
      try {
        const response = await fetch("/api/staff/card", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ objectId }),
        });
        const data = (await response.json()) as Partial<CardState> & {
          error?: string;
        };

        if (response.status === 401) {
          handleUnauthorized(data.error);
          return;
        }
        if (!response.ok || typeof data.objectId !== "string" || typeof data.stamps !== "number") {
          setCard(null);
          setErrorMessage(data.error ?? "Could not read that QR code.");
          return;
        }

        setCard({
          objectId: data.objectId,
          stamps: data.stamps,
          lastVisit: data.lastVisit ?? "Not yet stamped",
        });
      } catch {
        setErrorMessage("Network error while reading the card.");
      } finally {
        setLoadingCard(false);
      }
    },
    []
  );

  const startScanner = useCallback(async () => {
    if (scannerRef.current || startingScanner) {
      return;
    }
    clearFeedback();
    setCard(null);
    setStartingScanner(true);
    scanLockedRef.current = false;

    try {
      const { Html5Qrcode } = await import("html5-qrcode");
      const instance = new Html5Qrcode(SCANNER_ELEMENT_ID);
      scannerRef.current = instance;

      const onDecoded = (decodedText: string) => {
        if (scanLockedRef.current) {
          return;
        }
        scanLockedRef.current = true;
        void (async () => {
          await stopScanner();
          await fetchScannedCard(decodedText);
        })();
      };

      const config = { fps: 10, qrbox: { width: 240, height: 240 } };

      try {
        await instance.start({ facingMode: "environment" }, config, onDecoded, () => {});
      } catch {
        const cameras = await Html5Qrcode.getCameras();
        if (!cameras.length) {
          throw new Error("No camera found on this device.");
        }
        await instance.start(cameras[0].id, config, onDecoded, () => {});
      }

      setScanning(true);
    } catch (error) {
      await stopScanner();
      const detail =
        error instanceof Error && error.message
          ? error.message
          : "Could not access the camera. Please allow camera permission in your browser.";
      setErrorMessage(detail);
    } finally {
      setStartingScanner(false);
    }
  }, [fetchScannedCard, startingScanner, stopScanner]);

  async function handleLogin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearFeedback();
    setLoggingIn(true);
    try {
      const response = await fetch("/api/staff/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      const data = (await response.json()) as {
        authenticated?: boolean;
        error?: string;
      };

      if (!response.ok || !data.authenticated) {
        setErrorMessage(data.error ?? "Login failed. Please check your PIN.");
        return;
      }

      setPin("");
      setAuthenticated(true);
    } catch {
      setErrorMessage("Network error. Please make sure the local server is running.");
    } finally {
      setLoggingIn(false);
    }
  }

  async function handleLogout() {
    await stopScanner();
    clearFeedback();
    setCard(null);
    try {
      await fetch("/api/staff/logout", { method: "POST" });
    } catch {
      // Clear local UI state even if request fails.
    }
    setAuthenticated(false);
  }

  async function handleCardAction(action: "stamp" | "redeem") {
    if (!card || acting) {
      return;
    }
    setActing(true);
    clearFeedback();
    try {
      const endpoint = action === "stamp" ? "/api/staff/stamp" : "/api/staff/redeem";
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ objectId: card.objectId }),
      });
      const data = (await response.json()) as Partial<CardState> & {
        message?: string;
        error?: string;
      };

      if (response.status === 401) {
        handleUnauthorized(data.error);
        return;
      }

      if (!response.ok || typeof data.stamps !== "number") {
        setErrorMessage(data.error ?? "Action failed. Please try again.");
        return;
      }

      setCard({
        objectId: data.objectId ?? card.objectId,
        stamps: data.stamps,
        lastVisit: data.lastVisit ?? card.lastVisit,
      });
      setSuccessMessage(
        data.message ??
          (action === "stamp" ? "Stamp added!" : "Free coffee redeemed!")
      );
    } catch {
      setErrorMessage("Network error. Please try again.");
    } finally {
      setActing(false);
    }
  }

  if (!authenticated) {
    return (
      <section className="w-full max-w-sm rounded-3xl border border-[#e6dbd0] bg-white p-8 shadow-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#3e2723] text-xl text-white">
            ☕
          </div>
          <h1 className="text-xl font-bold text-[#2b1d14]">Demo Cafe Staff</h1>
          <p className="mt-1 text-sm text-[#6b5344]">Enter the staff PIN to continue.</p>
        </div>

        <form onSubmit={handleLogin} className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5 text-sm font-medium text-[#4a372b]">
            Staff PIN
            <input
              type="password"
              inputMode="numeric"
              autoComplete="current-password"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="Enter PIN"
              required
              maxLength={64}
              className="rounded-xl border border-[#d6c7b8] px-4 py-2.5 text-base text-[#2b1d14] focus:border-[#3e2723] focus:outline-none"
            />
          </label>

          <button
            type="submit"
            disabled={loggingIn || !pin}
            className="cursor-pointer rounded-full bg-[#3e2723] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#52352f] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loggingIn ? "Checking PIN..." : "Log in"}
          </button>
        </form>

        {errorMessage && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {errorMessage}
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="w-full max-w-md rounded-3xl border border-[#e6dbd0] bg-white p-6 shadow-sm sm:p-8">
      <div className="mb-6 flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#2b1d14]">Demo Cafe Staff</h1>
          <p className="text-xs text-[#6b5344]">Scan a customer&apos;s Google Wallet QR code</p>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="cursor-pointer rounded-full border border-[#d6c7b8] px-4 py-1.5 text-xs font-medium text-[#4a372b] transition hover:bg-[#f5ede4]"
        >
          Log out
        </button>
      </div>

      <div className="flex flex-col items-center gap-4">
        <div
          id={SCANNER_ELEMENT_ID}
          className={
            scanning || startingScanner
              ? "w-full overflow-hidden rounded-2xl border border-[#e6dbd0] bg-black"
              : "hidden"
          }
        />

        {!card && !loadingCard && (
          <div className="flex w-full flex-col gap-3">
            {!scanning ? (
              <button
                type="button"
                onClick={startScanner}
                disabled={startingScanner}
                className="w-full cursor-pointer rounded-full bg-[#3e2723] px-6 py-3.5 text-sm font-semibold text-white transition hover:bg-[#52352f] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {startingScanner ? "Starting camera..." : "Start camera scanner"}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void stopScanner()}
                className="w-full cursor-pointer rounded-full border border-[#d6c7b8] bg-white px-6 py-3 text-sm font-semibold text-[#4a372b] transition hover:bg-[#f5ede4]"
              >
                Stop camera
              </button>
            )}
          </div>
        )}

        {loadingCard && (
          <p className="py-6 text-sm font-medium text-[#6b5344]">
            Loading stamp card...
          </p>
        )}

        {card && (
          <div className="w-full rounded-2xl border border-[#e6dbd0] bg-[#faf6f1] p-5 text-center">
            <p className="text-xs font-medium tracking-wide text-[#6b5344] uppercase">
              Current stamps
            </p>
            <p className="mt-1 text-5xl font-bold text-[#2b1d14]">
              {card.stamps}
              <span className="text-2xl font-normal text-[#8c7262]">
                {" "}
                / {MAX_STAMPS}
              </span>
            </p>
            <p className="mt-2 text-xs text-[#6b5344]">
              Last visit: {card.lastVisit}
            </p>

            <div className="mt-5 flex flex-col gap-3">
              {card.stamps >= MAX_STAMPS ? (
                <button
                  type="button"
                  onClick={() => void handleCardAction("redeem")}
                  disabled={acting}
                  className="w-full cursor-pointer rounded-full bg-emerald-700 px-6 py-3.5 text-sm font-semibold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {acting ? "Redeeming..." : "Redeem free coffee"}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleCardAction("stamp")}
                  disabled={acting}
                  className="w-full cursor-pointer rounded-full bg-[#3e2723] px-6 py-3.5 text-sm font-semibold text-white transition hover:bg-[#52352f] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {acting ? "Adding stamp..." : "Add stamp"}
                </button>
              )}

              <button
                type="button"
                onClick={() => void startScanner()}
                disabled={acting}
                className="w-full cursor-pointer rounded-full border border-[#d6c7b8] bg-white px-6 py-2.5 text-sm font-medium text-[#4a372b] transition hover:bg-[#f5ede4] disabled:cursor-not-allowed disabled:opacity-60"
              >
                Scan next card
              </button>
            </div>
          </div>
        )}

        {successMessage && (
          <div
            role="status"
            className="w-full rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
          >
            {successMessage}
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="w-full rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {errorMessage}
          </div>
        )}
      </div>
    </section>
  );
}
