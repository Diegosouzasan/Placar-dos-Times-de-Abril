import { supabase } from "./supabaseClient";
import { resetRecessoDay } from './recesso';
import type { TeamName } from "../config/teams";

export interface RankedSeller {
  id: number;
  name: string;
  team: TeamName;
  sales: number;
  weeklySales: number;
  photoUrl: string;
  dailyGoal?: number; // Meta individual opcional
  isHybridInss?: boolean; // Se pertence ao subgrupo INSS no modo híbrido
}

export interface TeamData {
  id: number;
  teamName: string;
  category: string;
  leader: {
    name: string;
    photoUrl: string;
  };
  totalSales: number;
  isManualMode: boolean;
  manualTotal: number;
  dailyGoal: number;
  weeklyGoal: number;
  sellers: RankedSeller[];
  isHybridMode?: boolean;
  hybridDailyGoal?: number;
  hybridWeeklyGoal?: number;
}

export interface DashboardData {
  teams: TeamData[];
  winningTeam: TeamName | null;
  settings?: PlacarSettings;
}

export interface PlacarSettings {
  id: number;
  daily_goal: number;
  weekly_goal: number;
  is_meta_active: boolean;
  meta_days: string;
  overlay_url: string;
  is_overlay_active: boolean;
  last_sync_at?: string; // Data e hora da última sincronização com Google Sheets
  category?: string;
}

export async function fetchPlacarData(category: string): Promise<DashboardData> {
  // 1. Fetch Teams for this category
  const { data: teamsData, error: teamsError } = await supabase
    .from("teams")
    .select("*")
    .eq("category", category)
    .order("id", { ascending: true });

  if (teamsError) throw teamsError;

  // 2. Fetch Sellers
  const { data: sellersData, error: sellersError } = await supabase
    .from("sellers")
    .select("*")
    .order("total_sales", { ascending: false });

  if (sellersError) throw sellersError;

  // 3. Fetch Settings for this category
  const { data: settingsData } = await supabase
    .from("placar_settings")
    .select("*")
    .eq("category", category)
    .single();

  // Parse overlay data once to use for teams and sellers
  let overlayData: any = {};
  try {
    if (settingsData?.overlay_url?.startsWith('{')) {
      overlayData = JSON.parse(settingsData.overlay_url);
    }
  } catch (e) {
    console.error("Error parsing overlay_url", e);
  }

  // 4. Assemble Dashboard Data
  const teams: TeamData[] = teamsData.map((t: any) => {
    // Parse hybrid settings
    const hybridTeamConfig = overlayData.hybridConfig?.[t.id];
    const isHybridMode = hybridTeamConfig?.active || false;
    const hybridDailyGoal = hybridTeamConfig?.dailyGoal || 0;
    const hybridWeeklyGoal = hybridTeamConfig?.weeklyGoal || 0;
    const inssSellerIds = hybridTeamConfig?.inssSellerIds || [];

    const teamSellers = sellersData
      .filter((s: any) => s.team_id === t.id)
      .map((s: any) => {
        // Parse individual seller goal
        const individualGoal = overlayData.sellerGoals?.[s.id];
        
        return {
          id: s.id,
          name: s.name,
          team: t.name as TeamName,
          sales: Number(s.total_sales),
          weeklySales: Number(s.weekly_sales || 0),
          photoUrl: s.photo_url || `/img/${encodeURIComponent(s.name.split(" ")[0])}.png`,
          dailyGoal: individualGoal ? Number(individualGoal) : undefined,
          isHybridInss: inssSellerIds.includes(s.id)
        };
      });

    const individualTotal = teamSellers.reduce((sum, s) => sum + s.sales, 0);
    const totalSales = t.is_manual_mode ? Number(t.manual_total) : individualTotal;

    // Parse team goals from overlay_url
    let teamDailyGoal = settingsData?.daily_goal || 20000;
    let teamWeeklyGoal = settingsData?.weekly_goal || 100000;
    
    if (overlayData.teamGoals?.[t.id]) {
      teamDailyGoal = overlayData.teamGoals[t.id].daily || teamDailyGoal;
      teamWeeklyGoal = overlayData.teamGoals[t.id].weekly || teamWeeklyGoal;
    }

    return {
      id: t.id,
      teamName: t.name,
      category: t.category,
      leader: {
        name: t.leader_name,
        photoUrl: t.leader_photo
      },
      totalSales,
      isManualMode: t.is_manual_mode,
      manualTotal: Number(t.manual_total),
      dailyGoal: teamDailyGoal,
      weeklyGoal: teamWeeklyGoal,
      sellers: teamSellers,
      isHybridMode,
      hybridDailyGoal,
      hybridWeeklyGoal
    };
  });

  // Calculate winning team
  let winningTeam: TeamName | null = null;
  if (teams.length >= 2) {
    if (teams[0].totalSales > teams[1].totalSales) winningTeam = teams[0].teamName as TeamName;
    else if (teams[1].totalSales > teams[0].totalSales) winningTeam = teams[1].teamName as TeamName;
  }

  return { teams, winningTeam, settings: settingsData };
}

// Settings and Meta Actions
export async function updateSettings(category: string, settings: Partial<PlacarSettings>) {
  const { error } = await supabase
    .from("placar_settings")
    .update(settings)
    .eq("category", category);
  if (error) throw error;
}

export async function updateTeam(teamId: number, data: { name?: string, leader_name?: string, leader_photo?: string }) {
  const { error } = await supabase
    .from("teams")
    .update(data)
    .eq("id", teamId);
  if (error) throw error;
}

export async function finalizeWeeklyMeta(category: string) {
  // 1. Get teams of this category
  const { data: teams } = await supabase
    .from("teams")
    .select("id")
    .eq("category", category);
  
  const teamIds = teams?.map(t => t.id) || [];

  if (teamIds.length > 0) {
    // 2. Reset all weekly_sales and total_sales for these teams
    const { error } = await supabase
      .from("sellers")
      .update({ 
        total_sales: 0,
        weekly_sales: 0 
      })
      .in("team_id", teamIds);
    
    if (error) throw error;
  }

  // 3. Deactivate meta for this category
  await updateSettings(category, { is_meta_active: false });
}

type PendingCampaignReset = { requestId: string, date: string, occurredAt: string };
let pendingCampaignReset: PendingCampaignReset | null = null;
const pendingResetStorageKey = 'recesso-pending-inss-reset';

function rememberCampaignReset(value: PendingCampaignReset | null) {
  pendingCampaignReset = value;
  try {
    if (value) localStorage.setItem(pendingResetStorageKey, JSON.stringify(value));
    else localStorage.removeItem(pendingResetStorageKey);
  } catch { /* In-memory retry remains available if the browser blocks storage. */ }
}

async function finishCampaignReset(input: PendingCampaignReset) {
  try {
    await resetRecessoDay(input);
    rememberCampaignReset(null);
  } catch {
    throw new Error('O diário INSS foi zerado. Tente novamente para confirmar o mesmo fechamento na campanha.');
  }
}

export async function resetDailySales(category: string) {
  if (category === 'INSS') {
    try {
      pendingCampaignReset ??= JSON.parse(localStorage.getItem(pendingResetStorageKey) || 'null');
    } catch { /* Retry using the in-memory operation. */ }
    if (pendingCampaignReset) {
      await finishCampaignReset(pendingCampaignReset);
      return;
    }
  }
  // 1. Get teams of this category
  const { data: teams, error: teamsError } = await supabase
    .from("teams")
    .select("id")
    .eq("category", category);
  
  if (teamsError) throw teamsError;
  const teamIds = teams?.map(t => t.id) || [];

  if (teamIds.length > 0) {
    // 2. Reset ONLY total_sales to 0 for these teams
    const occurredAt = new Date().toISOString();
    const { error } = await supabase
      .from("sellers")
      .update({ 
        total_sales: 0
      })
      .in("team_id", teamIds);
    
    if (error) throw error;
    if (category === 'INSS') {
      const date = new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(new Date(occurredAt));
      const operation = {date, occurredAt, requestId: 'inss-' + Date.now() + '-' + Math.random().toString(36).slice(2)};
      rememberCampaignReset(operation);
      await finishCampaignReset(operation);
    }
  }
}

// Control Actions
export async function updateSellerSales(sellerId: number, newDaySales: number, previous: number) {
  // To handle the weekly accumulation, we first need the current values
  const { data: seller, error: fetchError } = await supabase
    .from("sellers")
    .select("total_sales, weekly_sales")
    .eq("id", sellerId)
    .single();

  if (fetchError) throw fetchError;

  const currentDaySales = Number(seller.total_sales || 0);
  const currentWeeklySales = Number(seller.weekly_sales || 0);

  // The difference between the new input and the current day sales 
  // is what should be added/subtracted from the weekly total.
  const conflict = 'Outro lançamento alterou este vendedor. Confira o novo total e salve novamente.';
  const diff = newDaySales - currentDaySales;
  if (diff === 0) return;
  if (currentDaySales !== previous) throw new Error(conflict);
  const result = await supabase.rpc('registrar_venda_placar', {
    p_vendedor: sellerId, p_diario: newDaySales,
    p_anterior: seller.total_sales, p_semanal: seller.weekly_sales,
  });
  if (!result.error) {
    if (result.data !== true) throw new Error(conflict);
    return;
  }
  // Somente instalações que ainda não têm a função usam o fluxo anterior.
  // Uma resposta perdida pode já ter sido confirmada pelo banco.
  if (result.error.code !== 'PGRST202') {
    throw new Error('Não foi possível confirmar a venda. Confira o total atualizado antes de tentar novamente.');
  }
  const newWeeklySales = currentWeeklySales + diff;

  let change = supabase
    .from("sellers")
    .update({ 
      total_sales: newDaySales, 
      weekly_sales: Math.max(0, newWeeklySales) 
    })
    .eq("id", sellerId);
  change = seller.total_sales == null ? change.is("total_sales", null) : change.eq("total_sales", seller.total_sales);
  change = seller.weekly_sales == null ? change.is("weekly_sales", null) : change.eq("weekly_sales", seller.weekly_sales);
  const { data: changed, error } = await change.select('id').maybeSingle();
  if (error) throw error;
  if (!changed) throw new Error(conflict);

  const { error: historyError } = await supabase.from("sales_history").insert({
      seller_id: sellerId,
      amount: diff,
      created_at: new Date().toISOString()
  });
  if (historyError) {
    throw new Error('O total do vendedor foi alterado, mas a gravação do histórico não foi confirmada. Confira o dia antes de corrigir a Meta Recesso.');
  }
}

export async function toggleTeamMode(teamId: number, isManual: boolean, manualTotal: number) {
  const { error } = await supabase
    .from("teams")
    .update({ 
      is_manual_mode: isManual,
      manual_total: manualTotal 
    })
    .eq("id", teamId);
  if (error) throw error;
}

export async function addSeller(name: string, teamId: number, photoUrl?: string) {
  const { error } = await supabase
    .from("sellers")
    .insert([{ 
      name, 
      team_id: teamId, 
      photo_url: photoUrl || `/img/${encodeURIComponent(name.split(" ")[0])}.png`,
      total_sales: 0,
      weekly_sales: 0
    }]);
  if (error) throw error;
}

export async function deleteSeller(sellerId: number) {
  const { error } = await supabase
    .from("sellers")
    .delete()
    .eq("id", sellerId);
  if (error) throw error;
}

export async function moveSeller(sellerId: number, newTeamId: number) {
  const { error } = await supabase
    .from("sellers")
    .update({ team_id: newTeamId })
    .eq("id", sellerId);
  if (error) throw error;
}

export async function uploadFile(file: File, path: string, bucket: string = "media") {
  const fileExt = file.name.split('.').pop();
  const fileName = `${Math.random().toString(36).substring(2)}.${fileExt}`;
  const filePath = `${path}/${fileName}`;

  const { error: uploadError } = await supabase.storage
    .from(bucket)
    .upload(filePath, file);

  if (uploadError) throw uploadError;

  const { data } = supabase.storage
    .from(bucket)
    .getPublicUrl(filePath);

  return data.publicUrl;
}

// Relatórios
export async function fetchSalesHistory(startDate?: string, endDate?: string) {
  let query = supabase
    .from("sales_history")
    .select("*")
    .order('created_at', { ascending: false });

  if (startDate) {
    query = query.gte('created_at', `${startDate}T00:00:00.000Z`);
  }
  if (endDate) {
    query = query.lte('created_at', `${endDate}T23:59:59.999Z`);
  }
    
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

export async function resetSalesHistory() {
  const { error } = await supabase
    .from("sales_history")
    .delete()
    .neq("id", 0); // Delete all
  if (error) throw error;
}

export async function fetchAllMetadata() {
  const { data: teams } = await supabase.from("teams").select("*");
  const { data: sellers } = await supabase.from("sellers").select("*");
  return { teams: teams || [], sellers: sellers || [] };
}

// ============================================================
// LUNCH BREAK (Temporizador de Lanche)
// ============================================================

export interface LunchBreakRecord {
  id: string;
  seller_id: number;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number;
}

/** Inicia um novo intervalo de lanche para o vendedor */
export async function startLunchBreak(sellerId: number): Promise<LunchBreakRecord | null> {
  const { data, error } = await supabase
    .from("lunch_breaks")
    .insert({
      seller_id: sellerId,
      started_at: new Date().toISOString(),
      ended_at: null,
      duration_seconds: 0
    })
    .select()
    .single();

  if (error) throw error;
  return data;
}

/** Para o intervalo de lanche ativo (calcula duração) */
export async function stopLunchBreak(breakId: string): Promise<void> {
  const now = new Date();

  // Buscar o registro para calcular a duração
  const { data: breakRecord, error: fetchError } = await supabase
    .from("lunch_breaks")
    .select("started_at")
    .eq("id", breakId)
    .single();

  if (fetchError) throw fetchError;

  const startedAt = new Date(breakRecord.started_at);
  const durationSeconds = Math.round((now.getTime() - startedAt.getTime()) / 1000);

  const { error } = await supabase
    .from("lunch_breaks")
    .update({
      ended_at: now.toISOString(),
      duration_seconds: durationSeconds
    })
    .eq("id", breakId);

  if (error) throw error;
}

/** Edita a duração de um intervalo de lanche já registrado */
export async function updateLunchBreakDuration(breakId: string, newDurationSeconds: number): Promise<void> {
  const { data: breakRecord, error: fetchError } = await supabase
    .from("lunch_breaks")
    .select("started_at")
    .eq("id", breakId)
    .single();

  if (fetchError) throw fetchError;

  const startedAt = new Date(breakRecord.started_at);
  const newEndedAt = new Date(startedAt.getTime() + newDurationSeconds * 1000);

  const { error } = await supabase
    .from("lunch_breaks")
    .update({
      duration_seconds: newDurationSeconds,
      ended_at: newEndedAt.toISOString()
    })
    .eq("id", breakId);

  if (error) throw error;
}

/** Busca todos os intervalos ativos (ended_at IS NULL) */
export async function fetchActiveLunchBreaks(): Promise<LunchBreakRecord[]> {
  const { data, error } = await supabase
    .from("lunch_breaks")
    .select("*")
    .is("ended_at", null);

  if (error) throw error;
  return data || [];
}

/** Busca histórico de intervalos de lanche no período */
export async function fetchLunchBreakHistory(startDate?: string, endDate?: string): Promise<LunchBreakRecord[]> {
  let query = supabase
    .from("lunch_breaks")
    .select("*")
    .order('started_at', { ascending: false });

  if (startDate) {
    query = query.gte('started_at', `${startDate}T00:00:00.000Z`);
  }
  if (endDate) {
    query = query.lte('started_at', `${endDate}T23:59:59.999Z`);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

/** Busca todos os times cadastrados na base (id, name, category) */
export async function fetchAllTeamsBasic(): Promise<{ id: number; name: string; category: string; }[]> {
  const { data, error } = await supabase
    .from("teams")
    .select("id, name, category")
    .order("name", { ascending: true });

  if (error) throw error;
  return data || [];
}

