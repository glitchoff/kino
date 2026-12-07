import { LivePlayer } from "./Player.js";

export default function App() {
  const server =
    new URLSearchParams(location.search).get("server") ?? "http://localhost:3401";
  return (
    <main style={{ padding: 24, maxWidth: 480 }}>
      <h1 style={{ fontSize: 16 }}>kino live player</h1>
      <LivePlayer server={server} />
    </main>
  );
}
