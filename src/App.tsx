import { DiscoBallScene } from "@/components/canvas/DiscoBallScene";
import { MusicPlayer } from "@/components/MusicPlayer";

export function App() {
  return (
    <main className="h-screen w-screen overflow-hidden">
      <DiscoBallScene />
      <MusicPlayer />
    </main>
  );
}
