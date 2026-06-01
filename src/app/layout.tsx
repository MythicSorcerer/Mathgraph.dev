// Root layout for the Next.js App Router. Every route inherits the
// html/body shell defined here. We also import the global stylesheet
// (Tailwind directives + a few base styles) and set page metadata.

import type { Metadata } from "next";

import "./globals.css";

export const metadata: Metadata = {
  title: "MathGraph — AI Math Learning",
  description:
    "An AI-powered math tutor that draws graphs, runs checkpoint quizzes, " +
    "and teaches step-by-step.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="h-full">
      <body className="h-full bg-slate-950 text-slate-100">{children}</body>
    </html>
  );
}
