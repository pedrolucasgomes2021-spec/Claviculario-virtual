import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { supabase as supabaseClient, supabaseConfigured } from "./lib/supabase";

// Só é usado depois da checagem supabaseConfigured (tela de configuração
// pendente caso contrário); os guards `if (!supabase)` seguem valendo.
const supabase = supabaseClient as SupabaseClient;
import {
  BOARD_LABELS,
  canCheckoutDirectly,
  formatClock,
  formatDateTime,
  nextFreeNumber,
  parseBoard,
  validateKeyNumber,
  validatePersonName,
  type Board,
  type Category,
} from "./lib/logic";

interface KeyRow {
  id: number;
  board: Board;
  number: number;
  name: string;
  location_id: number | null;
  location_name: string | null;
  category: Category;
  status: "available" | "out";
  current_holder: string | null;
  checked_out_at: string | null;
  pending_count: number;
}

interface LocationRow {
  id: number;
  board: Board;
  name: string;
}

interface RequestRow {
  id: number;
  key_id: number;
  person: string;
  status: "pending" | "approved" | "refused";
  created_at: string;
}

interface MovementRow {
  id: number;
  board: Board;
  key_number: number;
  key_name: string;
  category: Category;
  type: "checkout" | "return";
  person: string;
  released_by: string | null;
  created_at: string;
}

type View = "quadro" | "gerenciador";

function errMessage(e: unknown): string {
  if (e && typeof e === "object" && "message" in e) return String((e as { message: unknown }).message);
  return "Algo deu errado. Tente de novo.";
}

export default function App() {
  const [board, setBoard] = useState<Board>(() =>
    parseBoard(new URLSearchParams(window.location.search).get("board")),
  );
  const [view, setView] = useState<View>("quadro");
  const [keys, setKeys] = useState<KeyRow[]>([]);
  const [locations, setLocations] = useState<LocationRow[]>([]);
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [history, setHistory] = useState<MovementRow[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "available" | "out">("all");
  const [categoryFilter, setCategoryFilter] = useState<"all" | Category>("all");
  const [selected, setSelected] = useState<KeyRow | null>(null);
  const [clock, setClock] = useState(() => new Date());
  const noticeTimer = useRef<number | undefined>(undefined);

  const flash = useCallback((msg: string) => {
    setNotice(msg);
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 6000);
  }, []);

  useEffect(() => {
    const t = window.setInterval(() => setClock(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const loadState = useCallback(async () => {
    if (!supabase) return;
    const { data, error: err } = await supabase.rpc("public_state");
    if (err) throw err;
    setKeys((data?.keys ?? []) as KeyRow[]);
    setLocations((data?.locations ?? []) as LocationRow[]);
  }, []);

  const loadManager = useCallback(async () => {
    if (!supabase) return;
    const [req, hist] = await Promise.all([
      supabase.from("checkout_requests").select("*").order("created_at", { ascending: false }).limit(200),
      supabase.from("movements").select("*").order("created_at", { ascending: false }).limit(500),
    ]);
    if (req.error) throw req.error;
    if (hist.error) throw hist.error;
    setRequests((req.data ?? []) as RequestRow[]);
    setHistory((hist.data ?? []) as MovementRow[]);
  }, []);

  const reload = useCallback(async () => {
    try {
      await loadState();
      if (session) await loadManager();
      setError(null);
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setLoading(false);
    }
  }, [loadState, loadManager, session]);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Atualiza a grade sozinha quando algo muda (retirada, solicitação, etc.).
  useEffect(() => {
    if (!supabase) return;
    const channel = supabase
      .channel("claviculario")
      .on("postgres_changes", { event: "*", schema: "public", table: "keys" }, () => void reload())
      .on("postgres_changes", { event: "*", schema: "public", table: "checkout_requests" }, () => void reload())
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [reload]);

  const switchBoard = (b: Board) => {
    setBoard(b);
    const url = new URL(window.location.href);
    url.searchParams.set("board", b);
    window.history.replaceState(null, "", url);
  };

  const boardKeys = useMemo(() => keys.filter((k) => k.board === board), [keys, board]);
  const visibleKeys = useMemo(() => {
    const q = search.trim().toLowerCase();
    return boardKeys.filter((k) => {
      if (statusFilter !== "all" && k.status !== statusFilter) return false;
      if (categoryFilter !== "all" && k.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        String(k.number).includes(q) ||
        k.name.toLowerCase().includes(q) ||
        (k.location_name ?? "").toLowerCase().includes(q) ||
        (k.current_holder ?? "").toLowerCase().includes(q)
      );
    });
  }, [boardKeys, search, statusFilter, categoryFilter]);

  const pending = requests.filter((r) => r.status === "pending");
  const keyById = useMemo(() => new Map(keys.map((k) => [k.id, k])), [keys]);

  if (!supabaseConfigured) return <ConfigPending />;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-key" aria-hidden>🔑</span>
          <div>
            <h1>Claviculário Virtual</h1>
            <p>{formatClock(clock)} · horário de Brasília</p>
          </div>
        </div>
        <nav className="view-tabs" aria-label="Área">
          <button className={view === "quadro" ? "active" : ""} onClick={() => setView("quadro")}>
            Quadro de chaves
          </button>
          <button className={view === "gerenciador" ? "active" : ""} onClick={() => setView("gerenciador")}>
            Gerenciador FM{session && pending.length > 0 ? ` (${pending.length})` : ""}
          </button>
        </nav>
      </header>

      {notice && <div className="notice ok" role="status">{notice}</div>}
      {error && <div className="notice err" role="alert">{error}</div>}

      <div className="board-switch" role="tablist" aria-label="Ambiente">
        {(Object.keys(BOARD_LABELS) as Board[]).map((b) => {
          const list = keys.filter((k) => k.board === b);
          const out = list.filter((k) => k.status === "out").length;
          return (
            <button key={b} role="tab" aria-selected={board === b}
              className={board === b ? "active" : ""} onClick={() => switchBoard(b)}>
              {BOARD_LABELS[b]}
              <small>{list.length - out} no quadro · {out} retiradas</small>
            </button>
          );
        })}
      </div>

      {view === "quadro" ? (
        <>
          <div className="filters">
            <input type="search" placeholder="Buscar por número, chave, local ou nome…"
              value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Buscar chave" />
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)} aria-label="Disponibilidade">
              <option value="all">Todas</option>
              <option value="available">No quadro</option>
              <option value="out">Retiradas</option>
            </select>
            <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value as typeof categoryFilter)} aria-label="Categoria">
              <option value="all">Azul e vermelha</option>
              <option value="azul">🔵 Normal</option>
              <option value="vermelha">🔴 Restrita</option>
            </select>
          </div>
          <p className="legend">
            <span className="dot azul" /> Azul: retira direto, só o nome.{" "}
            <span className="dot vermelha" /> Vermelha: restrita, precisa de liberação do gerenciador.
          </p>

          {loading ? (
            <p className="empty">Carregando o quadro…</p>
          ) : boardKeys.length === 0 ? (
            <div className="empty">
              <p><strong>Nenhuma chave cadastrada na {BOARD_LABELS[board]} ainda.</strong></p>
              <p>O gerenciador cadastra as chaves na aba “Gerenciador FM”.</p>
            </div>
          ) : visibleKeys.length === 0 ? (
            <p className="empty">Nenhuma chave bate com essa busca/filtro.</p>
          ) : (
            <section className="pegboard" aria-label={`Grade de chaves — ${BOARD_LABELS[board]}`}>
              {visibleKeys.map((k, i) => (
                <button key={k.id} className={`hook ${k.status} ${k.category}`}
                  style={{ animationDelay: `${(i % 12) * 0.35}s` }}
                  onClick={() => setSelected(k)}
                  aria-label={`Chave ${k.number}, ${k.name}, ${k.category === "vermelha" ? "restrita" : "normal"}, ${k.status === "available" ? "no quadro" : `retirada por ${k.current_holder}`}`}>
                  <span className="peg" aria-hidden />
                  {k.status === "available" ? (
                    <span className="key-swing" aria-hidden>
                      <span className="ring" />
                      <span className={`tag ${k.category}`}>{k.number}</span>
                      <span className="key-body"><span className="key-teeth" /></span>
                    </span>
                  ) : (
                    <span className="out-tag" aria-hidden>
                      <strong>{k.number}</strong>
                      <small>com {k.current_holder}</small>
                    </span>
                  )}
                  <span className="hook-name">{k.name}</span>
                  {k.location_name && <span className="hook-loc">{k.location_name}</span>}
                  {k.pending_count > 0 && k.status === "available" && (
                    <span className="pending-badge">aguardando liberação</span>
                  )}
                </button>
              ))}
            </section>
          )}
        </>
      ) : (
        <Manager
          session={session}
          board={board}
          keys={keys}
          locations={locations}
          pending={pending}
          history={history}
          keyById={keyById}
          reload={reload}
          flash={flash}
          setError={setError}
        />
      )}

      {selected && (
        <KeyModal
          keyRow={keyById.get(selected.id) ?? selected}
          close={() => setSelected(null)}
          done={async (msg) => {
            setSelected(null);
            flash(msg);
            await reload();
          }}
        />
      )}

      <footer>
        Toque numa chave para retirar ou devolver. Data e horário são registrados automaticamente.
      </footer>
    </div>
  );
}

function ConfigPending() {
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-key" aria-hidden>🔑</span>
          <div>
            <h1>Claviculário Virtual</h1>
            <p>Configuração pendente</p>
          </div>
        </div>
      </header>
      <div className="card config">
        <h2>Falta conectar o banco de dados (Supabase)</h2>
        <p>
          O site já está publicado, mas ainda não sabe onde guardar as chaves, solicitações e o
          histórico. Nenhum dado falso é mostrado enquanto isso.
        </p>
        <ol>
          <li>Crie um projeto gratuito em <strong>supabase.com</strong>.</li>
          <li>No SQL Editor do projeto, rode o arquivo <code>supabase/setup.sql</code> deste repositório.</li>
          <li>Em Authentication → Users, crie o usuário do gerenciador de facilities.</li>
          <li>
            No GitHub, em Settings → Secrets and variables → Actions → Variables, crie{" "}
            <code>VITE_SUPABASE_URL</code> e <code>VITE_SUPABASE_ANON_KEY</code> com os valores de
            Project Settings → API do Supabase.
          </li>
          <li>Reexecute o workflow “Publicar no GitHub Pages” (aba Actions) ou faça um novo push na main.</li>
        </ol>
        <p>O passo a passo completo está no README do repositório.</p>
      </div>
    </div>
  );
}

function KeyModal({ keyRow, close, done }: {
  keyRow: KeyRow;
  close: () => void;
  done: (msg: string) => Promise<void>;
}) {
  const [name, setName] = useState(keyRow.status === "out" ? keyRow.current_holder ?? "" : "");
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const restricted = !canCheckoutDirectly(keyRow.category);

  const submit = async () => {
    if (!supabase) return;
    const person = validatePersonName(name);
    if (!person) {
      setLocalError("Informe seu nome (pelo menos 2 letras).");
      return;
    }
    setBusy(true);
    setLocalError(null);
    try {
      if (keyRow.status === "out") {
        const { error } = await supabase.rpc("return_key", { p_key_id: keyRow.id, p_person: person });
        if (error) throw error;
        await done(`Chave ${keyRow.number} devolvida. Obrigado, ${person}!`);
      } else if (restricted) {
        const { error } = await supabase.rpc("request_red_key", { p_key_id: keyRow.id, p_person: person });
        if (error) throw error;
        await done(`Solicitação enviada, ${person}. A chave ${keyRow.number} só sai após a liberação do gerenciador.`);
      } else {
        const { error } = await supabase.rpc("checkout_blue_key", { p_key_id: keyRow.id, p_person: person });
        if (error) throw error;
        await done(`Chave ${keyRow.number} retirada por ${person}. Bom trabalho!`);
      }
    } catch (e) {
      setLocalError(errMessage(e));
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={close} aria-label="Fechar">×</button>
        <div className={`modal-tag ${keyRow.category}`}>{keyRow.number}</div>
        <h2>{keyRow.name}</h2>
        <p className="modal-meta">
          {BOARD_LABELS[keyRow.board]}
          {keyRow.location_name ? ` · ${keyRow.location_name}` : ""} ·{" "}
          {restricted ? "🔴 Restrita" : "🔵 Normal"}
        </p>
        {keyRow.status === "out" ? (
          <p>Retirada por <strong>{keyRow.current_holder}</strong> em {formatDateTime(keyRow.checked_out_at)}.</p>
        ) : restricted ? (
          <p>Esta chave é restrita: informe seu nome e aguarde a <strong>liberação do gerenciador de facilities</strong>.</p>
        ) : (
          <p>Informe seu nome para retirar. Data e horário entram automaticamente.</p>
        )}
        <label>
          Seu nome
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus
            placeholder="Nome e sobrenome" autoComplete="name"
            onKeyDown={(e) => { if (e.key === "Enter") void submit(); }} />
        </label>
        {localError && <p className="notice err">{localError}</p>}
        <button className="primary big" disabled={busy} onClick={() => void submit()}>
          {busy ? "Registrando…" : keyRow.status === "out"
            ? "Devolver chave"
            : restricted ? "Solicitar liberação" : "Retirar chave"}
        </button>
      </div>
    </div>
  );
}

function Manager({ session, board, keys, locations, pending, history, keyById, reload, flash, setError }: {
  session: Session | null;
  board: Board;
  keys: KeyRow[];
  locations: LocationRow[];
  pending: RequestRow[];
  history: MovementRow[];
  keyById: Map<number, KeyRow>;
  reload: () => Promise<void>;
  flash: (m: string) => void;
  setError: (m: string | null) => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  // Formulário de chave (criar/editar)
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formBoard, setFormBoard] = useState<Board>(board);
  const [number, setNumber] = useState("");
  const [name, setName] = useState("");
  const [locationId, setLocationId] = useState<string>("");
  const [newLocation, setNewLocation] = useState("");
  const [category, setCategory] = useState<Category>("azul");
  const [histBoard, setHistBoard] = useState<"all" | Board>("all");
  const [histType, setHistType] = useState<"all" | "checkout" | "return">("all");
  const [histSearch, setHistSearch] = useState("");

  useEffect(() => { setFormBoard(board); }, [board]);

  if (!supabase) return null;

  if (!session) {
    const login = async () => {
      setBusy(true);
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      setBusy(false);
      if (error) setError("Login não aceito. Confira o e-mail e a senha do gerenciador.");
      else { setError(null); flash("Bem-vindo, gerenciador de facilities."); }
    };
    return (
      <div className="card narrow">
        <h2>Área do gerenciador de facilities</h2>
        <p>Entre com o usuário criado no Supabase Auth. É ele quem gerencia os dois quadros, libera chaves vermelhas e vê o histórico.</p>
        <label>E-mail do gerenciador
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
        </label>
        <label>Senha
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            onKeyDown={(e) => { if (e.key === "Enter") void login(); }} />
        </label>
        <button className="primary big" disabled={busy || !email || !password} onClick={() => void login()}>
          {busy ? "Entrando…" : "Entrar"}
        </button>
      </div>
    );
  }

  const boardLocations = locations.filter((l) => l.board === formBoard);
  const suggested = nextFreeNumber(keys.filter((k) => k.board === formBoard).map((k) => k.number));

  const resetForm = () => {
    setEditingId(null); setNumber(""); setName(""); setLocationId(""); setNewLocation(""); setCategory("azul");
  };

  const saveKey = async () => {
    const n = validateKeyNumber(number || String(suggested));
    if (!n) { setError("Número da chave inválido."); return; }
    if (name.trim().length < 1) { setError("Dê um nome para a chave (ex.: Sala de reuniões)."); return; }
    setBusy(true);
    try {
      let locId: number | null = locationId ? Number(locationId) : null;
      if (newLocation.trim()) {
        const { data, error } = await supabase.from("locations")
          .insert({ board: formBoard, name: newLocation.trim() }).select("id").single();
        if (error) throw error;
        locId = data.id as number;
      }
      const payload = { board: formBoard, number: n, name: name.trim(), location_id: locId, category };
      const { error } = editingId
        ? await supabase.from("keys").update(payload).eq("id", editingId)
        : await supabase.from("keys").insert(payload);
      if (error) {
        if (String(error.message).includes("duplicate") || error.code === "23505") {
          throw new Error(`Já existe a chave ${n} na ${BOARD_LABELS[formBoard]}.`);
        }
        throw error;
      }
      flash(editingId ? `Chave ${n} atualizada.` : `Chave ${n} cadastrada na ${BOARD_LABELS[formBoard]}.`);
      resetForm();
      await reload();
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const removeKey = async (k: KeyRow) => {
    if (k.status === "out") { setError("Só dá para remover chave que está no quadro."); return; }
    if (!window.confirm(`Remover a chave ${k.number} (${k.name}) da ${BOARD_LABELS[k.board]}? O histórico dela continua guardado.`)) return;
    const { error } = await supabase.from("keys").delete().eq("id", k.id);
    if (error) { setError(errMessage(error)); return; }
    flash(`Chave ${k.number} removida.`);
    await reload();
  };

  const decide = async (r: RequestRow, approve: boolean) => {
    setBusy(true);
    const { error } = await supabase.rpc(approve ? "approve_request" : "refuse_request", { p_request_id: r.id });
    setBusy(false);
    if (error) { setError(errMessage(error)); return; }
    const k = keyById.get(r.key_id);
    flash(approve
      ? `Chave ${k?.number ?? ""} liberada para ${r.person}.`
      : `Solicitação de ${r.person} recusada.`);
    await reload();
  };

  const visibleHistory = history.filter((m) => {
    if (histBoard !== "all" && m.board !== histBoard) return false;
    if (histType !== "all" && m.type !== histType) return false;
    const q = histSearch.trim().toLowerCase();
    if (!q) return true;
    return m.person.toLowerCase().includes(q) || m.key_name.toLowerCase().includes(q) ||
      String(m.key_number).includes(q);
  });

  return (
    <div className="manager">
      <div className="card">
        <div className="card-head">
          <h2>Solicitações de chaves restritas {pending.length > 0 && `(${pending.length})`}</h2>
          <button onClick={() => void supabase.auth.signOut()}>Sair</button>
        </div>
        {pending.length === 0 ? (
          <p>Nenhuma solicitação pendente. Quando alguém pedir uma chave vermelha, aparece aqui.</p>
        ) : (
          <ul className="request-list">
            {pending.map((r) => {
              const k = keyById.get(r.key_id);
              return (
                <li key={r.id}>
                  <div>
                    <strong>Chave {k?.number} — {k?.name}</strong>
                    <span>{k ? BOARD_LABELS[k.board] : ""} · pedida por {r.person} em {formatDateTime(r.created_at)}</span>
                  </div>
                  <div className="row-actions">
                    <button className="primary" disabled={busy} onClick={() => void decide(r, true)}>Liberar</button>
                    <button disabled={busy} onClick={() => void decide(r, false)}>Recusar</button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="card">
        <h2>{editingId ? "Editar chave" : "Cadastrar chave"}</h2>
        <div className="form-grid">
          <label>Ambiente
            <select value={formBoard} onChange={(e) => { setFormBoard(e.target.value as Board); setLocationId(""); }}>
              <option value="portaria">Portaria</option>
              <option value="fm">Time de FM</option>
            </select>
          </label>
          <label>Número
            <input inputMode="numeric" placeholder={String(suggested)} value={number}
              onChange={(e) => setNumber(e.target.value)} />
          </label>
          <label>Nome da chave
            <input placeholder="Ex.: Sala de reuniões" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>Categoria
            <select value={category} onChange={(e) => setCategory(e.target.value as Category)}>
              <option value="azul">🔵 Azul — normal</option>
              <option value="vermelha">🔴 Vermelha — restrita</option>
            </select>
          </label>
          <label>Local (opcional)
            <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
              <option value="">Sem local</option>
              {boardLocations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
          <label>Ou novo local
            <input placeholder="Ex.: Bloco A" value={newLocation} onChange={(e) => setNewLocation(e.target.value)} />
          </label>
        </div>
        <div className="row-actions">
          <button className="primary" disabled={busy} onClick={() => void saveKey()}>
            {editingId ? "Salvar alterações" : "Cadastrar chave"}
          </button>
          {editingId && <button onClick={resetForm}>Cancelar edição</button>}
        </div>
      </div>

      <div className="card">
        <h2>Chaves cadastradas ({keys.length})</h2>
        {keys.length === 0 ? <p>Nenhuma ainda. Cadastre a primeira acima.</p> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Quadro</th><th>Nº</th><th>Chave</th><th>Local</th><th>Cor</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {keys.map((k) => (
                  <tr key={k.id}>
                    <td>{BOARD_LABELS[k.board]}</td>
                    <td>{k.number}</td>
                    <td>{k.name}</td>
                    <td>{k.location_name ?? "—"}</td>
                    <td>{k.category === "vermelha" ? "🔴 Restrita" : "🔵 Normal"}</td>
                    <td>{k.status === "available" ? "No quadro" : `Com ${k.current_holder}`}</td>
                    <td className="row-actions">
                      <button onClick={() => {
                        setEditingId(k.id); setFormBoard(k.board); setNumber(String(k.number));
                        setName(k.name); setLocationId(k.location_id ? String(k.location_id) : "");
                        setNewLocation(""); setCategory(k.category);
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}>Editar</button>
                      <button onClick={() => void removeKey(k)}>Remover</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h2>Histórico de retiradas e devoluções</h2>
        <div className="filters">
          <input type="search" placeholder="Buscar por pessoa, chave ou número…"
            value={histSearch} onChange={(e) => setHistSearch(e.target.value)} aria-label="Buscar no histórico" />
          <select value={histBoard} onChange={(e) => setHistBoard(e.target.value as typeof histBoard)} aria-label="Quadro">
            <option value="all">Portaria e FM</option>
            <option value="portaria">Portaria</option>
            <option value="fm">Time de FM</option>
          </select>
          <select value={histType} onChange={(e) => setHistType(e.target.value as typeof histType)} aria-label="Tipo">
            <option value="all">Retiradas e devoluções</option>
            <option value="checkout">Só retiradas</option>
            <option value="return">Só devoluções</option>
          </select>
        </div>
        {visibleHistory.length === 0 ? <p>Nenhum registro ainda.</p> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Data e horário</th><th>Quadro</th><th>Chave</th><th>Movimento</th><th>Pessoa</th><th>Liberação</th></tr></thead>
              <tbody>
                {visibleHistory.map((m) => (
                  <tr key={m.id}>
                    <td>{formatDateTime(m.created_at)}</td>
                    <td>{BOARD_LABELS[m.board]}</td>
                    <td>{m.category === "vermelha" ? "🔴" : "🔵"} {m.key_number} — {m.key_name}</td>
                    <td>{m.type === "checkout" ? "Retirada" : "Devolução"}</td>
                    <td>{m.person}</td>
                    <td>{m.released_by ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
