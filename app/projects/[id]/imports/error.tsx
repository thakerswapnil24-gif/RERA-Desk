"use client"; // error screens must run in the browser
import { useParams } from "next/navigation";

/**
 * Shown when an import page or action fails unexpectedly - most often a file far
 * above the 5 MB limit, which the server refuses before the import can explain why.
 */
export default function ImportError({ error, retry }: { error: unknown; retry: () => void }) {
  const { id } = useParams<{ id: string }>();
  const digest = error instanceof Error && "digest" in error ? String((error as Error & { digest?: string }).digest ?? "") : "";
  return (
    <div className="card" role="alert">
      <h2>The upload could not be completed</h2>
      <p>
        Nothing was imported. If the file is larger than 5 MB, split the statement into shorter periods and upload each part. Otherwise try again; if it keeps
        failing, note the reference below for support.
      </p>
      {digest ? <p className="muted">Reference: {digest}</p> : null}
      <p>
        <button type="button" onClick={() => retry()}>
          Try again
        </button>{" "}
        <a href={`/projects/${id}/imports`}>Back to imports</a>
      </p>
    </div>
  );
}
