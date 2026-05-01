import { useEffect, useState } from "react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../components/ui/tabs";
import { api } from "../lib/api";
import DatabaseTab from "../components/DatabaseTab";
import AttendanceTab from "../components/AttendanceTab";
import TacticalBoardTab from "../components/TacticalBoardTab";
import { Trophy } from "lucide-react";

export default function Home() {
  const [players, setPlayers] = useState([]);
  const [attendees, setAttendees] = useState([]); // array of player objects
  const [teams, setTeams] = useState(null);

  const loadPlayers = async () => {
    try {
      const res = await api.get("/players");
      setPlayers(res.data || []);
    } catch {
      setPlayers([]);
    }
  };

  useEffect(() => {
    loadPlayers();
  }, []);

  return (
    <div className="min-h-screen" data-testid="home-page">
      {/* Header */}
      <header
        className="sticky top-0 z-40 border-b border-white/10 bg-black/70 backdrop-blur-xl"
        data-testid="app-header"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-md bg-[#CCFF00] flex items-center justify-center text-black">
              <Trophy size={20} strokeWidth={2.5} />
            </div>
            <div>
              <div className="font-heading text-2xl font-black uppercase tracking-tight leading-none">
                Viber Team Generator
              </div>
              <div className="text-xs uppercase tracking-[0.25em] text-[#A3A3A3] mt-1">
                Tactical · Balanced · Ready
              </div>
            </div>
          </div>
          <div className="hidden md:flex items-center gap-6 text-xs uppercase tracking-widest text-[#A3A3A3]">
            <span data-testid="stat-players">Players <b className="text-white ml-1">{players.length}</b></span>
            <span data-testid="stat-attendees">Attendees <b className="text-white ml-1">{attendees.length}</b></span>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="mb-10">
          <h1 className="font-heading text-4xl sm:text-5xl lg:text-6xl font-black uppercase tracking-tight">
            Build your squad.
            <span className="block text-[#CCFF00]">Balance the match.</span>
          </h1>
          <p className="mt-4 max-w-2xl text-[#A3A3A3] leading-relaxed">
            Import your roster, drop in Viber screenshots to mark attendees, and generate
            tactically balanced teams in seconds.
          </p>
        </div>

        <Tabs defaultValue="database" className="w-full">
          <TabsList
            className="bg-[#141414] border border-white/10 p-1 rounded-lg"
            data-testid="tabs-list"
          >
            <TabsTrigger
              value="database"
              className="uppercase tracking-wider text-xs font-bold data-[state=active]:bg-[#CCFF00] data-[state=active]:text-black px-6 py-2"
              data-testid="tab-database"
            >
              1 · Database
            </TabsTrigger>
            <TabsTrigger
              value="attendance"
              className="uppercase tracking-wider text-xs font-bold data-[state=active]:bg-[#CCFF00] data-[state=active]:text-black px-6 py-2"
              data-testid="tab-attendance"
            >
              2 · Attendance
            </TabsTrigger>
            <TabsTrigger
              value="tactical"
              className="uppercase tracking-wider text-xs font-bold data-[state=active]:bg-[#CCFF00] data-[state=active]:text-black px-6 py-2"
              data-testid="tab-tactical"
            >
              3 · Tactical Board
            </TabsTrigger>
          </TabsList>

          <TabsContent value="database" className="mt-6">
            <DatabaseTab players={players} reload={loadPlayers} />
          </TabsContent>
          <TabsContent value="attendance" className="mt-6">
            <AttendanceTab
              players={players}
              attendees={attendees}
              setAttendees={setAttendees}
            />
          </TabsContent>
          <TabsContent value="tactical" className="mt-6">
            <TacticalBoardTab
              attendees={attendees}
              teams={teams}
              setTeams={setTeams}
            />
          </TabsContent>
        </Tabs>
      </main>

      <footer className="border-t border-white/10 mt-20 py-8 text-center text-xs uppercase tracking-[0.3em] text-[#A3A3A3]">
        Built for managers · {new Date().getFullYear()}
      </footer>
    </div>
  );
}
