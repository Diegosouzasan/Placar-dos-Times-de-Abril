import { useEffect, useState, useRef, useSyncExternalStore } from "react";
import { fetchPlacarData, updateSettings, type DashboardData, type RankedSeller } from "./services/SupabaseService";
import { supabase } from "./services/supabaseClient";
import { TeamBoard } from "./components/TeamBoard";
import { MetaCelebration } from "./components/MetaCelebration";
import type { Team300kCelebration } from "./components/MetaCelebration";
import { FloatingParticles } from "./components/FloatingParticles";
import Controller from "./components/Controller";
import { CategorySelection } from "./components/CategorySelection";
import Reports from "./components/Reports";
import { motion, AnimatePresence } from "framer-motion";
import { VideoPreloader } from "./components/VideoPreloader";
import { ScoreboardTitle, ScoreboardLogo } from "./components/ScoreboardBrand";
import { useRecessoDisplay } from "./services/useRecessoDisplay";
import { RecessoDisplay } from "./components/RecessoDisplay";
import { isRecessoDestination } from "./services/recesso";
import { useAtiva } from "./services/useAtiva";
import { isAtivaDestination } from "./services/ativa";
import { AtivaBoard, AtivaDemo } from "./components/AtivaBoard";

function subscribeRoute(update: () => void) {
  window.addEventListener('hashchange', update);
  return () => window.removeEventListener('hashchange', update);
}

function App() {
  const route = useSyncExternalStore(subscribeRoute, () => window.location.hash).split('/');
  const category = route[1] === 'inss' ? 'INSS' : route[1] === 'clt' ? 'CLT' : null;
  const isAdmin = Boolean(category && route[2] === 'admin');
  const isRecesso = route[1] === 'meta-recesso';
  const isAtiva = route[1] === 'meta-recesso-ativa';
  const isDemo = import.meta.env.DEV && isAtiva && route[2] === 'demo';
  const [data, setData] = useState<DashboardData>({ teams: [], winningTeam: null });
  const [celebratingSeller, setCelebratingSeller] = useState<RankedSeller | null>(null);
  const [celebrating300k, setCelebrating300k] = useState<Team300kCelebration | null>(null);
  const [tvName, setTvName] = useState(() => localStorage.getItem('tvName') || "");
  const [tempTvName, setTempTvName] = useState("");
  const [now, setNow] = useState(new Date());
  const [isAudioEnabled, setIsAudioEnabled] = useState(false);
  const ativa = useAtiva(!isDemo && !isAdmin && Boolean(category || isAtiva || isRecesso), tvName);
  const showingAtiva = isAtiva || Boolean(!isAdmin && (category || isRecesso) && isAtivaDestination(ativa.goal, tvName));
  const campaign = useRecessoDisplay(!showingAtiva && (isRecesso || (category === 'INSS' && !isAdmin)));
  const showingCampaign = isRecesso || Boolean(category === 'INSS' && !isAdmin && campaign.snapshot &&
    isRecessoDestination(campaign.snapshot, category, tvName));
  
  const celebratedSellersRef = useRef<Set<number>>(new Set());
  const celebrated300kRef = useRef(false);
  const lastSalesRef = useRef<Record<number, number>>({});
  const categoryTeamIdsRef = useRef<Set<number>>(new Set());
  const isFirstLoadRef = useRef(true);

  // Helper: check if "Tropa de Elite" team hit 200k (CLT only)
  const check300kCelebration = (dashData: DashboardData) => {
    if (category !== 'CLT' || celebrated300kRef.current) return;
    const tropaTeam = dashData.teams.find(t =>
      t.teamName.toLowerCase().includes('tropa') ||
      t.teamName.toLowerCase().includes('elite')
    );
    if (tropaTeam && tropaTeam.totalSales >= 200000) {
      celebrated300kRef.current = true;
      setCelebrating300k({ teamName: tropaTeam.teamName, totalSales: tropaTeam.totalSales });
    }
  };

  // Busca inicial e Realtime
  useEffect(() => {
    if (!category || isAdmin || showingCampaign || showingAtiva) return;

    let closed = false;
    let channel: any;

    const init = async () => {
      try {
        const initialData = await fetchPlacarData(category);
        if (closed) return;
        
        // Inicializar mapa de vendas para evitar som no primeiro load
        const initialSales: Record<number, number> = {};
        const teamIds = new Set<number>();
        initialData.teams.forEach(t => {
           teamIds.add(t.id);
           t.sellers.forEach(s => {
              initialSales[s.id] = s.sales;
           });
        });
        lastSalesRef.current = initialSales;
        categoryTeamIdsRef.current = teamIds;

        setData(initialData);
        isFirstLoadRef.current = false;
        // Don't trigger 300k on first load – only on realtime updates
      } catch (err) {
        console.error("Erro ao carregar dados do Supabase:", err);
      }

    if (closed) return;
    // Configurar Realtime
    channel = supabase
      .channel(`dashboard-realtime-${category}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sellers' }, async (payload: any) => {
        if (closed) return;
        // Disparo imediato do áudio (antes do re-fetch para ser mais responsivo)
        if (payload.eventType === 'UPDATE' || payload.eventType === 'INSERT') {
           const updatedSeller = payload.new;
           const teamId = Number(updatedSeller.team_id);
           const sellerId = Number(updatedSeller.id);
           const isOurCategory = categoryTeamIdsRef.current.has(teamId);
           const wasOurCategory = Object.prototype.hasOwnProperty.call(lastSalesRef.current, sellerId);

           if (!isOurCategory && !wasOurCategory) {
              return; // Vendedor de outra categoria, ignora completamente
           }

           // Áudio: somente se o vendedor pertence à categoria atual
           if (isOurCategory) {
              const totalSales = Number(updatedSeller.total_sales ?? updatedSeller.totalSales ?? 0);
              const prevSales = lastSalesRef.current[sellerId] || 0;

              if (totalSales > prevSales) {
                 const audio = new Audio('/audio-cada-venda.mp3');
                 audio.play().catch(e => {
                    console.log('Audio play failed, disabling status:', e);
                    setIsAudioEnabled(false);
                 });
              }
              lastSalesRef.current[sellerId] = totalSales;
           } else {
              // Seller was ours but moved out. Remove from tracking.
              delete lastSalesRef.current[sellerId];
           }
        }

        const newData = await fetchPlacarData(category);
        if (closed) return;
        categoryTeamIdsRef.current = new Set(newData.teams.map(t => t.id));

        // ── Reset celebrações de vendedores cujas vendas caíram abaixo da meta ──
        // Isso permite que a comemoração dispare novamente após um reset diário
        newData.teams.forEach(t => {
          t.sellers.forEach(s => {
            const goal = s.dailyGoal || t.dailyGoal || newData.settings?.daily_goal || 20000;
            if (s.sales < goal && celebratedSellersRef.current.has(s.id)) {
              celebratedSellersRef.current.delete(s.id);
            }
          });
        });

        // ── Reset comemoração 300k se o total do time caiu abaixo de 200k ──
        const tropaCheck = newData.teams.find(t =>
          t.teamName.toLowerCase().includes('tropa') ||
          t.teamName.toLowerCase().includes('elite')
        );
        if (tropaCheck && tropaCheck.totalSales < 200000) {
          celebrated300kRef.current = false;
        }
        
        if (payload.eventType === 'UPDATE' || payload.eventType === 'INSERT') {
           const updatedSeller = payload.new;
           const sellerId = Number(updatedSeller.id);
           const totalSales = Number(updatedSeller.total_sales ?? updatedSeller.totalSales ?? 0);

           const sellerTeam = newData.teams.find(t => t.sellers.some(s => Number(s.id) === sellerId));
           const fullSeller = sellerTeam?.sellers.find(s => Number(s.id) === sellerId);
           const currentDailyGoal = fullSeller?.dailyGoal || sellerTeam?.dailyGoal || newData.settings?.daily_goal || 20000;

           if (totalSales >= currentDailyGoal && !celebratedSellersRef.current.has(sellerId)) {
              if (fullSeller) {
                 setCelebratingSeller(fullSeller);
                 celebratedSellersRef.current.add(sellerId);
              }
           }
        }
        
        // Check 300k milestone for Tropa de Elite
        check300kCelebration(newData);

        setData(newData);
      })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'teams' }, async () => {
          const newData = await fetchPlacarData(category);
          categoryTeamIdsRef.current = new Set(newData.teams.map(t => t.id));
          setData(newData);
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'placar_settings' }, async () => {
          const newData = await fetchPlacarData(category);
          setData(newData);
        })
        .subscribe();
    };

    init();

    return () => {
      closed = true;
      if (channel) {
        supabase.removeChannel(channel);
      }
    };
  }, [category, isAdmin, showingCampaign, showingAtiva]);

  // Timer para o ciclo das Metas Avulsas
  useEffect(() => {
    if (isAdmin) return;
    const timer = setInterval(() => {
      setNow(new Date());
    }, 10000); // Atualiza a cada 10 segundos
    return () => clearInterval(timer);
  }, [isAdmin]);

  if (isDemo) return <AtivaDemo />;
  if (showingAtiva) return <AtivaBoard {...ativa} tvName={tvName} audioEnabled={isAudioEnabled} onAudioEnabled={setIsAudioEnabled}
    admin={category ? '#/' + category.toLowerCase() + '/admin' : undefined} />;
  if (showingCampaign) return <RecessoDisplay {...campaign} />;
  if (route[1] === 'reports') return <Reports onBack={() => window.location.hash = '#/'} />;
  if (!category) {
    return <CategorySelection 
      onSelect={(cat) => window.location.hash = `#/${cat.toLowerCase()}`} 
      onOpenReports={() => window.location.hash = '#/reports'}
    />;
  }

  let overlayData = { 
    media: [] as string[], 
    index: 0, 
    targetTv: "Todas", 
    registeredTvs: [] as string[],
    activeTime: 1,
    pauseTime: 15,
    cycleStartTime: new Date().toISOString()
  };
  try {
    if (data.settings?.overlay_url?.startsWith('{')) {
       overlayData = { ...overlayData, ...JSON.parse(data.settings?.overlay_url) };
    } else if (data.settings?.overlay_url) {
       overlayData.media = [data.settings.overlay_url];
    }
  } catch(e) {
     console.error("Erro ao parsear overlay_url", e);
  }

  const handleRegisterTv = async (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    
    localStorage.setItem('tvName', trimmed);
    setTvName(trimmed);

    // Desbloquear áudio
    const audio = new Audio('/audio-cada-venda.mp3');
    audio.volume = 0;
    audio.play().then(() => setIsAudioEnabled(true)).catch(() => setIsAudioEnabled(false));

    // Adiciona no BD se não existir
    if (!overlayData.registeredTvs) overlayData.registeredTvs = [];
    if (!overlayData.registeredTvs.includes(trimmed)) {
       const newRegistered = [...overlayData.registeredTvs, trimmed];
       const newOverlay = { ...overlayData, registeredTvs: newRegistered };
       try {
         await updateSettings(category as string, { overlay_url: JSON.stringify(newOverlay) });
       } catch (err) { console.error(err); }
    }
  };

  if (!isAdmin && !tvName) {
    const existingTvs = Array.from(new Set([
      ...(overlayData.registeredTvs || []), 
      ...(data?.teams.map(t => t.teamName) || [])
    ])).filter(Boolean);

    return (
      <div className="min-h-screen bg-zinc-950 flex flex-col items-center justify-center p-4 text-white relative overflow-hidden">
        {/* Background Decor */}
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[60vw] h-[60vw] bg-emerald-500/5 blur-[120px] rounded-full pointer-events-none" />
        
        <motion.div 
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="w-full max-w-md bg-zinc-900/80 backdrop-blur-xl p-8 rounded-3xl border border-white/10 space-y-8 shadow-2xl relative z-10"
        >
          <div className="text-center space-y-2">
            <h1 className="text-2xl font-black uppercase tracking-widest text-emerald-400 drop-shadow-sm">Identificação da TV</h1>
            <p className="text-zinc-400 text-sm">Cadastre esta tela ou escolha um grupo existente para receber alertas.</p>
          </div>
          
          <div className="space-y-6">
            {existingTvs.length > 0 && (
              <div className="space-y-4">
                <div className="flex items-center gap-3 opacity-60">
                  <div className="h-px bg-zinc-700 flex-1" />
                  <span className="text-[10px] text-white font-bold uppercase tracking-widest">Opções Existentes</span>
                  <div className="h-px bg-zinc-700 flex-1" />
                </div>
                <div className="flex flex-wrap gap-2 justify-center max-h-32 overflow-y-auto pr-2 custom-scrollbar">
                  {existingTvs.map((tv, i) => (
                    <button
                      key={i}
                      onClick={() => setTempTvName(tv)}
                      className={`px-4 py-2 rounded-xl text-sm font-bold border transition-all duration-300 ${
                        tempTvName === tv 
                          ? 'bg-emerald-500/20 border-emerald-500 text-emerald-400 scale-105 shadow-[0_0_15px_rgba(16,185,129,0.2)]' 
                          : 'bg-black/40 border-zinc-800/50 text-zinc-400 hover:border-zinc-600 hover:text-zinc-300 hover:bg-zinc-800/80'
                      }`}
                    >
                      {tv}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-4">
              <div className="flex items-center gap-3 opacity-60">
                <div className="h-px bg-zinc-700 flex-1" />
                <span className="text-[10px] text-white font-bold uppercase tracking-widest">Ou Digite o Nome</span>
                <div className="h-px bg-zinc-700 flex-1" />
              </div>
              <input 
                type="text" 
                placeholder="Ex: Recepção, Equipe X..." 
                value={tempTvName}
                onChange={(e) => setTempTvName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && tempTvName.trim()) {
                    handleRegisterTv(tempTvName);
                  }
                }}
                className="w-full bg-black/60 border border-zinc-800 rounded-2xl p-4 text-center text-xl font-bold text-white placeholder-zinc-700 focus:border-emerald-500 focus:bg-black outline-none transition-all focus:shadow-[0_0_20px_rgba(16,185,129,0.15)]"
              />
            </div>
          </div>

          <button 
            onClick={() => handleRegisterTv(tempTvName)}
            disabled={!tempTvName.trim()}
            className="w-full bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:from-zinc-800 disabled:to-zinc-800 disabled:text-zinc-500 disabled:cursor-not-allowed py-4 rounded-2xl font-black uppercase tracking-widest transition-all shadow-lg hover:shadow-emerald-900/50 active:scale-95"
          >
            Confirmar e Entrar
          </button>
        </motion.div>
      </div>
    );
  }

  if (isAdmin) {
    return <Controller key={category} category={category} />;
  }


  const targetTv = overlayData.targetTv || "Todas";
  const isTargetAll = targetTv === "Todas" || targetTv === "Todas as TVs" || targetTv === "";
  
  // Lógica de Ciclo (Ativo / Pausa)
  let isTimerActive = true;
  if (overlayData.activeTime > 0 && (overlayData.pauseTime || 0) > 0) {
     const cycleDurationMs = (overlayData.activeTime + overlayData.pauseTime) * 60 * 1000;
     const activeDurationMs = overlayData.activeTime * 60 * 1000;
     const startTime = new Date(overlayData.cycleStartTime || now).getTime();
     const elapsedMs = now.getTime() - startTime;
     const timeInCycle = elapsedMs % cycleDurationMs;
     
     isTimerActive = timeInCycle < activeDurationMs;
  }

  const isOverlayActive = data.settings?.is_overlay_active && 
                          overlayData.media.length > 0 && 
                          (isTargetAll || targetTv === tvName) &&
                          isTimerActive;
  
  const currentMediaUrl = overlayData.media[overlayData.index] || "";

  return (
    <main className="relative h-[100dvh] w-screen bg-zinc-950 font-sans text-white overflow-hidden flex flex-col p-2 lg:p-6">
      
      {/* FULLSCREEN OVERLAY (METAS AVULSAS / SLIDES) */}
      <AnimatePresence>
        {isOverlayActive && currentMediaUrl && (
          <motion.div 
            initial={{ opacity: 0, scale: 1.1 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 1.1 }}
            className="fixed inset-0 z-[100] bg-black flex items-center justify-center p-4"
          >
             {currentMediaUrl.toLowerCase().includes('.mp4') || 
              currentMediaUrl.toLowerCase().includes('.mov') ||
              currentMediaUrl.toLowerCase().includes('.webm') ? (
               <video 
                 key={currentMediaUrl}
                 src={currentMediaUrl} 
                 className="w-full h-full object-contain shadow-[0_0_50px_rgba(255,255,255,0.2)]" 
                 autoPlay 
                 loop 
                 muted 
                 playsInline 
               />
             ) : (
               <img 
                 key={currentMediaUrl}
                 src={currentMediaUrl} 
                 className="w-full h-full object-contain shadow-[0_0_50px_rgba(255,255,255,0.2)]" 
                 alt="Meta Especial" 
                 onError={(e) => {
                    e.currentTarget.style.display = 'none';
                 }}
               />
             )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* BOLA COM BLUR DE FUNDO */}
      <motion.div
        className={`absolute top-[10%] left-[20%] w-[60vw] h-[60vw] max-w-[600px] max-h-[600px] rounded-full blur-[120px] pointer-events-none ${
          category === 'INSS' ? 'bg-emerald-500/20' : 'bg-teal-500/20'
        }`}
        animate={{
          x: ["0vw", "20vw", "-20vw", "10vw", "0vw"],
          y: ["0vh", "30vh", "10vh", "-20vh", "0vh"],
          scale: [1, 1.2, 0.8, 1.1, 1],
        }}
        transition={{
          duration: 20,
          repeat: Infinity,
          ease: "easeInOut",
        }}
      />

      <FloatingParticles />

      {/* CABEÇALHO DO PLACAR */}
      <div className="relative z-20 flex-shrink-0 flex items-center justify-center mb-4 lg:mb-6 pt-6 px-4 lg:px-10 min-h-[80px]">
        {/* Lado Esquerdo: Voltar */}
        <div className="absolute left-4 lg:left-10">
          <button 
            onClick={() => window.location.hash = ""}
            className="text-zinc-500 hover:text-white transition-colors flex items-center gap-2 font-bold uppercase tracking-widest text-xs"
          >
            ← Voltar
          </button>
        </div>
        
        {/* Centro: Título + Logo */}
        <div className="flex items-center gap-4 lg:gap-8">
          {category === 'CLT' && data.teams.length > 0 && data.teams.some(t => t.isHybridMode) && (
            <img
              src={
                data.teams[0].teamName.toUpperCase() === "TROPA DE ELITE" ? "/img/Logos/Logo Tropa de Elite.png" :
                data.teams[0].teamName.toUpperCase() === "AGUIAS" ? "/img/Logos/Logo Aguias.png" :
                data.teams[0].teamName.toUpperCase() === "PATROAS" ? "/img/Logos/Logo Patroas.png" :
                `/img/Logos/Logo ${data.teams[0].teamName}.png`
              }
              alt="Logo Equipe"
              className="w-16 lg:w-24 h-auto object-contain drop-shadow-[0_0_15px_rgba(255,255,255,0.3)]"
            />
          )}
          <ScoreboardTitle>Placar {category}</ScoreboardTitle>
        </div>

        {/* Lado Direito: Audio Status */}
        <div className="absolute right-4 lg:right-10">
          <AnimatePresence>
            {!isAudioEnabled && (
              <motion.div 
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, scale: 0.8 }}
                className="flex items-center gap-4"
              >
                 <button 
                   onClick={() => {
                      const audio = new Audio('/audio-cada-venda.mp3');
                      audio.volume = 0;
                      audio.play().then(() => setIsAudioEnabled(true)).catch(console.error);
                   }}
                   className="flex items-center gap-2 bg-red-500/20 text-red-400 border border-red-500/30 px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest animate-pulse hover:bg-red-500/30 transition-colors"
                 >
                    Ativar Som
                 </button>
                 <div className="w-10 h-10 flex items-center justify-center rounded-full bg-white/5 border border-white/10">
                    <div className="w-2 h-2 rounded-full bg-red-500 shadow-[0_0_10px_rgba(239,68,68,0.5)]" />
                 </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* DASHBOARD GRID */}
      <div className={`relative z-10 flex-1 w-full mx-auto grid gap-4 lg:gap-8 min-h-0 pb-4 px-4 lg:px-6 ${
        data.teams.length === 1 ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-2'
      }`}>
        {data.teams.map((team) => (
          <div key={team.id} className="relative min-h-0 h-full flex flex-col rounded-[2.5rem] overflow-hidden glass-panel">
            <TeamBoard 
              teamData={team as any} 
              isWinning={data.winningTeam === team.teamName && data.teams.length > 1} 
              dailyGoal={team.dailyGoal}
              weeklyGoal={team.weeklyGoal}
              isSingleTeam={data.teams.length === 1}
            />
          </div>
        ))}
        {data.teams.length === 0 && (
          <div className="col-span-full text-center text-zinc-500 font-mono text-xl mt-20 animate-pulse">
            Sincronizando dados {category}...
          </div>
        )}
      </div>

      {/* PRÉ-CARREGAMENTO DE VÍDEOS */}
      <VideoPreloader data={data} />

      {/* OVERLAY DE COMEMORAÇÃO */}
      <MetaCelebration 
        seller={celebratingSeller} 
        onFinished={() => setCelebratingSeller(null)}
        isAudioEnabled={isAudioEnabled}
        team300k={celebrating300k}
        onTeam300kFinished={() => setCelebrating300k(null)}
      />

      {/* LOGO INFERIOR */}
      <div className="absolute bottom-2 lg:bottom-4 left-1/2 -translate-x-1/2 z-20 pointer-events-none">
        <ScoreboardLogo />
      </div>

      {/* BOTAO PARA REDEFINIR NOME DA TV */}
      <button 
        onClick={() => { localStorage.removeItem('tvName'); setTvName(""); setTempTvName(""); }}
        className="absolute bottom-4 left-4 z-30 px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest text-zinc-500 hover:text-white bg-black/50 hover:bg-black/80 border border-white/5 hover:border-white/20 rounded-full transition-all flex items-center gap-2"
        title="Redefinir Nome da TV"
      >
        <span>TV: {tvName}</span>
        <span>✏️</span>
      </button>

      {/* BOTAO PARA ADMIN */}
      <a 
        href={`#/${category.toLowerCase()}/admin`} 
        className="absolute bottom-4 right-4 z-30 p-2 bg-white/5 hover:bg-white/10 rounded-full opacity-20 hover:opacity-100 transition-opacity"
        title="Painel de Controle"
      >
        <span className="sr-only">Admin</span>
        ⚙️
      </a>
    </main>
  );
}

export default App;
