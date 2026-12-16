"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, IdeaItem, post, PostItem, POSTS_CHANGED, ymd } from "@/lib/client";
import { evergreenInfo } from "@/lib/evergreen";
import BrainDumpTab from "@/components/BrainDumpTab";
import IdeaEditor from "@/components/IdeaEditor";
import FilesTab from "@/components/FilesTab";
import CalendarTab from "@/components/CalendarTab";
import GridTab from "@/components/GridTab";
import PostEditor from "@/components/PostEditor";
import PostReady from "@/components/PostReady";
import ToPostTab from "@/components/ToPostTab";
import { takeSharedFiles } from "@/lib/pwa";
import InstallHint from "@/components/InstallHint";
import { applyLook, isLook } from "@/lib/themes";

export default function Home() {
  const [who, setWho] = useState<string | null | undefined>(undefined);
  const [licensed, setLicensed] = useState(true);
  const check = useCallback(() => {
    fetch("/api/session").then((r) => r.json()).then((j) => { setLicensed(j.licensed !== false); setWho(j.who); }).catch(() => setWho(null));
  }, []);
  useEffect(check, [check]);
  if (who === undefined) return <main><p className="muted">Loading…</p></main>;
  if (who !== "owner") return <Login onDone={check} />;
  if (!licensed) return <License onDone={check} />;
  return <Studio />;
}

function Login({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  return (
    <main>
      <h1>Content Studio</h1>
      <form className="card" onSubmit={async (e) => {
        e.preventDefault();
        try { await post("/api/login", { password: pw, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }); onDone(); } catch (x: any) { setErr(x.message); }
      }}>
        <input type="password" placeholder="Password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
        <button style={{ width: "100%" }}>Open</button>
        {err && <p className="err">{err}</p>}
      </form>
    </main>
  );
}

function License({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [support, setSupport] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<{ support: string }>("GET", "/api/license").then((j) => setSupport(j.support || "")).catch(() => {}); }, []);
  return (
    <main>
      <h1>Welcome to your Content Studio</h1>
      <form className="card" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr("");
        try { await post("/api/license", { code }); onDone(); } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
      }}>
        <p>One last step: paste the license code from your purchase email. You only do this once.</p>
        <textarea placeholder="CS1-…" value={code} onChange={(e) => setCode(e.target.value)} rows={4} autoFocus />
        <button style={{ width: "100%" }} disabled={busy || !code.trim()}>{busy ? "Checking…" : "Unlock my studio"}</button>
        {err && <p className="err">{err}</p>}
        {support && <p className="muted">Need help? {support}</p>}
      </form>
    </main>
  );
}

type Tab = "post" | "calendar" | "grid" | "dump" | "files";
// Simple line icons for the bottom tab bar (shown on phones).
const ICON: Record<Tab, React.ReactNode> = {
  post: <path d="M21 3 10 14M21 3l-7 18-4-7-7-4 18-7Z" />,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  grid: <><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M9 3v18M15 3v18M3 9h18M3 15h18" /></>,
  dump: <><path d="M9 18h6M10 21h4" /><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3Z" /></>,
  files: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />,
};
const TABS: { id: Tab; label: string; title: string }[] = [
  { id: "post", label: "To post", title: "To post" },
  { id: "calendar", label: "Calendar", title: "Calendar" },
  { id: "grid", label: "Grid", title: "Grid" },
  { id: "dump", label: "Brain dump", title: "Brain dump" },
  { id: "files", label: "Files", title: "Files" },
];
/** What the editor is showing: an existing post, or a new one (optionally on a day, optionally starting with files). */
export type Editing = { id: string } | { newOn: string | null; files?: File[] } | null;

function Studio() {
  // The look is saved in the studio, so a change on one phone shows on every device.
  useEffect(() => {
    fetch("/api/look").then((r) => r.json()).then((j) => { if (isLook(j.look)) applyLook(j.look); }).catch(() => {});
  }, []);
  const [tab, setTab] = useState<Tab>(() => {
    if (typeof window === "undefined") return "calendar";
    const t = window.location.hash.slice(1);
    if (t.startsWith("ready=")) return "post";
    return TABS.some((x) => x.id === t) ? (t as Tab) : "calendar";
  });
  const [posts, setPosts] = useState<PostItem[] | null>(null);
  const [err, setErr] = useState("");
  const [editing, setEditingRaw] = useState<Editing>(null);
  const [editKey, setEditKey] = useState(0);
  const setEditing = (e: Editing) => { setEditKey((k) => k + 1); setEditingRaw(e); };
  const [readyId, setReadyId] = useState<string | null>(null);
  const [ideas, setIdeas] = useState<IdeaItem[] | null>(null);
  const [ideaId, setIdeaId] = useState<string | null>(null);
  const [ideaKey, setIdeaKey] = useState(0);
  const openIdea = (id: string | null) => { setIdeaKey((k) => k + 1); setIdeaId(id); };
  const photoInput = useRef<HTMLInputElement>(null);
  // Links from Claude chats open one post: <site>/#post=<id>
  const linked = useRef(typeof window === "undefined" ? "" : (window.location.hash.match(/^#post=([\w-]+)/) || [])[1] || "");
  // ...and one brain dump item: <site>/#idea=<id>
  const linkedIdea = useRef(typeof window === "undefined" ? "" : (window.location.hash.match(/^#idea=([\w-]+)/) || [])[1] || "");
  // ...and a post reminder opens the post ready to go: <site>/#ready=<id>
  const linkedReady = useRef(typeof window === "undefined" ? "" : (window.location.hash.match(/^#ready=([\w-]+)/) || [])[1] || "");

  // Photos shared into the app from the phone's Gallery (Android home-screen app).
  useEffect(() => {
    takeSharedFiles().then((files) => { if (files.length) setEditing({ newOn: null, files }); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = useCallback(async () => {
    try { setPosts((await api<{ posts: PostItem[] }>("GET", "/api/posts")).posts); setErr(""); }
    catch (e: any) { setErr(e.message || "Couldn't load posts"); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  // Evergreen repost cards the server just put on the calendar.
  useEffect(() => {
    window.addEventListener(POSTS_CHANGED, refresh);
    return () => window.removeEventListener(POSTS_CHANGED, refresh);
  }, [refresh]);
  const refreshIdeas = useCallback(async () => {
    try { setIdeas((await api<{ ideas: IdeaItem[] }>("GET", "/api/ideas")).ideas); }
    catch (e: any) { setErr(e.message || "Couldn't load the brain dump"); }
  }, []);
  useEffect(() => { refreshIdeas(); }, [refreshIdeas]);
  useEffect(() => {
    if (!ideas || !linkedIdea.current) return;
    const id = linkedIdea.current; linkedIdea.current = "";
    if (ideas.some((i) => i.id === id)) { setTab("dump"); openIdea(id); }
    else setErr("That brain dump item isn't in the studio any more.");
  }, [ideas]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!posts || !linked.current) return;
    const id = linked.current; linked.current = "";
    if (posts.some((p) => p.id === id)) setEditing({ id });
    else setErr("That post isn't in the studio any more.");
  }, [posts]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!posts || !linkedReady.current) return;
    const id = linkedReady.current; linkedReady.current = "";
    if (posts.some((p) => p.id === id)) { setTab("post"); setEditingRaw(null); setReadyId(id); }
    else setErr("That post isn't in the studio any more.");
  }, [posts]); // eslint-disable-line react-hooks/exhaustive-deps
  // A reminder tapped while the studio is already open: open that post.
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.serviceWorker) return;
    const onMsg = (e: MessageEvent) => {
      const m = typeof e.data?.url === "string" ? e.data.url.match(/#ready=([\w-]+)/) : null;
      if (e.data?.type !== "open" || !m) return;
      linkedReady.current = m[1];
      refresh();
    };
    navigator.serviceWorker.addEventListener("message", onMsg);
    return () => navigator.serviceWorker.removeEventListener("message", onMsg);
  }, [refresh]);
  useEffect(() => { history.replaceState(null, "", `#${tab}`); window.scrollTo(0, 0); }, [tab]);

  const open = (p: PostItem) => setEditing({ id: p.id });
  const current = editing && "id" in editing ? posts?.find((p) => p.id === editing.id) : undefined;
  const readyPost = readyId ? posts?.find((p) => p.id === readyId) : undefined;
  const currentIdea = ideaId ? ideas?.find((i) => i.id === ideaId) : undefined;
  const savedIdea = (i: IdeaItem) => setIdeas((xs) => [i, ...(xs || []).filter((x) => x.id !== i.id)]);
  const saved = (p: PostItem) => setPosts((ps) => (ps || []).map((x) => (x.id === p.id ? p : x)));
  // Evergreen recycle: best posts, repost dates, posts waiting for their numbers.
  const info = useMemo(() => evergreenInfo(posts || [], ymd(new Date())), [posts]);
  const reposted = (orig: PostItem, copy: PostItem) => {
    setPosts((ps) => [...(ps || []).map((x) => (x.id === orig.id ? orig : x)), copy]);
    setReadyId(null);
    setEditing({ id: copy.id });
  };

  return (
    <>
      <main className="with-nav">
        <div className="top">
          <h1>{TABS.find((t) => t.id === tab)!.title}</h1>
          {tab !== "files" && tab !== "dump" && (
            <div className="topbtns">
              <button className="light" onClick={() => photoInput.current?.click()}>From photos</button>
              <button onClick={() => setEditing({ newOn: null })}>+ New</button>
              <input ref={photoInput} type="file" accept="image/*,video/*" multiple hidden
                onChange={(e) => { const f = [...(e.target.files || [])]; e.target.value = ""; if (f.length) setEditing({ newOn: null, files: f }); }} />
            </div>
          )}
        </div>
        {tab === "post" && <InstallHint />}
        {err && <p className="err">{err}</p>}
        {tab !== "files" && tab !== "dump" && posts === null && !err && <p className="muted">Loading…</p>}
        {tab === "dump" && ideas === null && !err && <p className="muted">Loading…</p>}
        {tab === "post" && posts && <ToPostTab posts={posts} ideas={ideas} info={info} onOpen={(p) => setReadyId(p.id)} onSaved={saved} onRepost={reposted} />}
        {tab === "calendar" && posts && <CalendarTab posts={posts} onOpen={open} onNew={(day) => setEditing({ newOn: day })} />}
        {tab === "grid" && posts && <GridTab posts={posts} onOpen={open} onChanged={refresh} />}
        {tab === "dump" && ideas && (
          <BrainDumpTab ideas={ideas} onOpen={(i) => openIdea(i.id)}
            onAdded={(i) => setIdeas((xs) => [i, ...(xs || [])])} />
        )}
        {tab === "files" && <FilesTab />}
      </main>
      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? "on" : ""} aria-current={tab === t.id ? "page" : undefined} onClick={() => setTab(t.id)}>
            <svg className="ticon" viewBox="0 0 24 24" aria-hidden="true">{ICON[t.id]}</svg>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
      {editing && (
        <PostEditor
          key={editKey}
          initial={current}
          info={current ? info.get(current.id) : undefined}
          onRepost={reposted}
          newOn={"newOn" in editing ? editing.newOn : null}
          startFiles={"newOn" in editing ? editing.files : undefined}
          onReady={(id) => { setEditingRaw(null); setReadyId(id); }}
          seriesList={[...new Set((posts || []).map((p) => p.series).filter(Boolean))]}
          onCreated={(p) => { setPosts((ps) => [...(ps || []), p]); setEditingRaw({ id: p.id }); }}
          onSaved={saved}
          onDeleted={(id) => { setPosts((ps) => (ps || []).filter((x) => x.id !== id)); setEditingRaw(null); }}
          onClose={() => setEditingRaw(null)}
        />
      )}
      {currentIdea && !editing && (
        <IdeaEditor
          key={ideaKey}
          initial={currentIdea}
          posts={posts || []}
          onSaved={savedIdea}
          onDeleted={(id) => { setIdeas((xs) => (xs || []).filter((x) => x.id !== id)); setIdeaId(null); }}
          onClose={() => setIdeaId(null)}
          onOpenPost={(p) => setEditing({ id: p.id })}
          onPostMade={(p) => { setPosts((ps) => [...(ps || []), p]); setEditing({ id: p.id }); }}
        />
      )}
      {readyPost && !editing && (
        <PostReady
          key={readyPost.id}
          p={readyPost}
          info={info.get(readyPost.id)}
          onSaved={saved}
          onRepost={reposted}
          onEdit={() => { setReadyId(null); setEditing({ id: readyPost.id }); }}
          onClose={() => setReadyId(null)}
        />
      )}
    </>
  );
}
