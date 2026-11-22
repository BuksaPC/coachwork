const P: Record<string, string> = {
  body: 'M3 15l1.5-4.5L8 8h8l3.5 3.5L21 15v2H3zM7 17a2 2 0 104 0M13 17a2 2 0 104 0',
  sculpt: 'M5 19c4-1 6-3 7-7l4-4 3 3-4 4c-4 1-6 3-7 7zM15 5l2-2 4 4-2 2',
  blueprint: 'M3 17c3 0 4-8 8-8s5 6 10 6M3 20h18M5 4v3M5 4h3M19 4h-3M19 4v3',
  panels: 'M4 5h16v14H4zM4 11h16M12 5v6',
  fixtures: 'M12 3l2.5 5 5.5.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.5-.8z',
  wheels: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 9a3 3 0 100 6 3 3 0 000-6zM12 3v6M12 15v6M3 12h6M15 12h6',
  chassis: 'M4 9h16M4 15h16M6 6v12M18 6v12M6 9l12 6M18 9L6 15',
  engine: 'M4 9h3l2-2h6l2 2h3v7h-3l-2 2H9l-2-2H4zM2 11v3M22 11v3',
  drivetrain: 'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v4M12 18v4M2 12h4M18 12h4M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3',
  interior: 'M7 4h5l1 9h5l2 3v4H6zM6 20V8',
  paint: 'M12 3c4 5 6 8 6 11a6 6 0 11-12 0c0-3 2-6 6-11z',
  summary: 'M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 15h7M9 18h4',
  export: 'M12 3v12M7 10l5 5 5-5M4 20h16'
};
export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={P[name] ?? P.body} />
    </svg>
  );
}
