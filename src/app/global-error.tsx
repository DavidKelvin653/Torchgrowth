"use client";
/** When even the frame of the page broke. It may show on a customer's own domain, so it does not name Torch. */
export default function Broken({ reset }: { error: Error; reset: () => void }) {
  return <html lang="en"><head><title>This page did not open</title></head><body style={{ font: "16px/1.5 system-ui, sans-serif", margin: 0, padding: "15vh 24px", colorScheme: "light dark" }}><main style={{ maxWidth: 480, margin: "0 auto" }}><h1 style={{ fontSize: 24 }}>This page did not open</h1><p>Something went wrong on our side. Please try again.</p><button onClick={() => reset()} style={{ font: "inherit", minHeight: 44, padding: "0 20px" }}>Try again</button></main></body></html>;
}
