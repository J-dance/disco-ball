import { DiscoBallScene } from "@/components/canvas/DiscoBallScene";
import { MusicPlayer } from "@/components/MusicPlayer";

export function App() {
  return (
    <main className="h-screen w-screen overflow-hidden">
      <h1 className="sr-only">Disco ball</h1>
      <DiscoBallScene />
      <MusicPlayer />
    </main>
  );
}
