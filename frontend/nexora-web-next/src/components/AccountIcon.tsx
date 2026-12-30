const paths = {
  profile: "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2",
  notifications: "M5 10a7 7 0 0 1 14 0v4l2 3H3l2-3ZM10 20q2 2 4 0",
  appearance: "M3 7h6m4 0h8M3 17h10m4 0h4M13 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z",
  security: "M12 2 3 6v5q0 7 9 11 9-4 9-11V6Zm-4 10 3 3 5-6",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  refresh: "M20 10a8 8 0 1 0-2 8M20 4v6h-6",
  logout: "M10 3H4v18h6m-1-9h12m-5-5 5 5-5 5",
};
export default function AccountIcon({ name }: { name: keyof typeof paths }) {
  return <svg width="20" height="20" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
