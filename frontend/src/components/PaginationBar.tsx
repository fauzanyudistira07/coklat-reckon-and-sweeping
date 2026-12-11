"use client";

import React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

interface PaginationBarProps {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange?: (nextSize: number) => void;
  pageSizeOptions?: number[];
}

export function PaginationBar({
  page,
  pageSize,
  total,
  totalPages,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50],
}: PaginationBarProps) {
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);

  const pages: number[] = [];
  const winStart = Math.max(1, page - 2);
  const winEnd = Math.min(totalPages, winStart + 4);
  for (let i = winStart; i <= winEnd; i++) {
    pages.push(i);
  }

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t text-xs"
      style={{
        borderColor: "var(--color-border-subtle)",
        color: "var(--color-text-secondary)",
      }}
    >
      <div className="flex items-center gap-3">
        <span className="font-mono-tabular">
          Menampilkan <strong style={{ color: "var(--color-text-primary)" }}>{start}–{end}</strong> dari{" "}
          <strong style={{ color: "var(--color-text-primary)" }}>{total}</strong> data
        </span>
        {onPageSizeChange && (
          <label className="flex items-center gap-1.5">
            <span>Baris:</span>
            <select
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="px-2 py-1 rounded-md border font-mono-tabular text-xs cursor-pointer"
              style={{
                backgroundColor: "var(--color-bg-surface-elevated)",
                borderColor: "var(--color-border-default)",
                color: "var(--color-text-primary)",
              }}
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onPageChange(page - 1)}
          disabled={page <= 1}
          className="tactile-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          style={{
            backgroundColor: "var(--color-bg-surface-elevated)",
            borderColor: "var(--color-border-default)",
            color: "var(--color-text-primary)",
          }}
        >
          <ChevronLeft size={14} strokeWidth={1.75} />
          Prev
        </button>

        {pages.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onPageChange(p)}
            className="tactile-btn min-w-[30px] px-2 py-1.5 rounded-md border font-mono-tabular font-semibold cursor-pointer"
            style={{
              backgroundColor:
                p === page
                  ? "var(--color-brand-primary)"
                  : "var(--color-bg-surface-elevated)",
              borderColor:
                p === page
                  ? "var(--color-brand-primary)"
                  : "var(--color-border-default)",
              color:
                p === page
                  ? "var(--color-text-on-brand)"
                  : "var(--color-text-primary)",
            }}
          >
            {p}
          </button>
        ))}

        <button
          type="button"
          onClick={() => onPageChange(page + 1)}
          disabled={page >= totalPages}
          className="tactile-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          style={{
            backgroundColor: "var(--color-bg-surface-elevated)",
            borderColor: "var(--color-border-default)",
            color: "var(--color-text-primary)",
          }}
        >
          Next
          <ChevronRight size={14} strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );
}
