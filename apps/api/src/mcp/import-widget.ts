import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export const importTool = "open_device_import";
export const submitTool = "import_widget_files";
export const importUri = "ui://epsilon/device-import-v7.html";
const mimeType = "text/html;profile=mcp-app";

export function registerImportView(server: McpServer, origin: string) {
  server.registerResource(
    "Direct file import",
    importUri,
    {
      mimeType,
      _meta: { ui: { csp: { connectDomains: [origin], resourceDomains: [] } } },
    },
    async () => ({
      contents: [
        {
          uri: importUri,
          mimeType,
          text: html.replace(
            "__EPSILON_UPLOAD__",
            new URL("/mcp/widget-upload", origin).href,
          ),
          _meta: {
            ui: {
              prefersBorder: true,
              csp: { connectDomains: [origin], resourceDomains: [] },
            },
            "openai/widgetCSP": {
              connect_domains: [origin],
              resource_domains: [],
            },
            "openai/widgetDescription":
              "Choose song files from ChatGPT or this device, review types and key, then import and track progress.",
          },
        },
      ],
    }),
  );
}

// All private data comes from the host at runtime. Never put URLs in HTML,
// widget state, error messages or model context.
const html = String.raw`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <style>
      :root {
        color-scheme: light dark;
        font: 14px/1.45 system-ui;
        --accent: #006464;
        --line: #d9dfdf;
        --soft: #f3f6f6;
        --bad: #b32a30;
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --accent: #46d7d3;
          --line: #424747;
          --soft: #222626;
          --bad: #ffa7a7;
        }
      }
      * {
        box-sizing: border-box;
      }
      body {
        margin: 0;
        padding: 16px;
        color: light-dark(#1c2323, #eee);
      }
      header,
      .row,
      footer,
      nav {
        display: flex;
        gap: 8px;
        align-items: center;
        flex-wrap: wrap;
      }
      header {
        justify-content: space-between;
        margin-bottom: 13px;
      }
      h1 {
        font-size: 18px;
        margin: 0;
        line-height: 1.25;
      }
      small {
        font-size: 12px;
        opacity: 0.77;
      }
      .info,
      .name {
        flex: 1;
        min-width: 90px;
        overflow-wrap: anywhere;
      }
      label {
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .device-picker,
      button,
      select {
        font: inherit;
        min-height: 36px;
        border: 1px solid var(--line);
        border-radius: 9px;
        color: inherit;
        background: transparent;
        padding: 6px 10px;
        cursor: pointer;
      }
      .device-picker {
        position: relative;
        overflow: hidden;
        background: Canvas;
      }
      .device-picker:focus-within {
        outline: 2px solid var(--accent);
      }
      .device-picker:has(:disabled) {
        opacity: 0.5;
      }
      #local {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        opacity: 0;
        cursor: inherit;
      }
      .device-picker,
      button {
        font-weight: 550;
      }
      button:hover:enabled,
      select:hover:enabled {
        background: var(--soft);
      }
      button:disabled,
      select:disabled {
        cursor: default;
        opacity: 0.5;
      }
      nav {
        padding: 14px 8px;
        justify-content: center;
        border: 1px dashed var(--line);
        border-radius: 12px;
      }
      nav small {
        width: 100%;
        text-align: center;
      }
      nav button {
        background: Canvas;
      }
      .row {
        border-bottom: 1px solid var(--line);
        padding: 8px 0;
      }
      .row select {
        max-width: 48%;
      }
      .remove {
        border: 0;
        font-size: 20px;
        padding: 0;
        width: 36px;
      }
      #list,
      #results {
        max-height: 240px;
        overflow: auto;
      }
      footer {
        margin-top: 12px;
        padding-bottom: 10px;
        justify-content: flex-end;
      }
      #start {
        background: var(--accent);
        color: light-dark(white, #111);
        border-color: var(--accent);
      }
      #start:enabled:hover {
        filter: brightness(1.12);
      }
      #status {
        flex: 1;
        min-width: 130px;
        overflow-wrap: anywhere;
      }
      .bad {
        color: var(--bad);
      }
      .ok {
        color: var(--accent);
      }
      progress {
        width: 100%;
        height: 6px;
        accent-color: var(--accent);
      }
      [hidden] {
        display: none !important;
      }
    </style>
  </head>
  <body>
    <header>
      <div class="info">
        <small>
          Epsilon ·
          <span id="heading"></span>
        </small>
        <h1 id="title"></h1>
        <span id="arr"></span>
      </div>
      <label>
        <span id="keyLabel"></span>
        <select id="key" disabled></select>
      </label>
    </header>
    <nav id="pick">
      <button hidden id="library"></button>
      <label class="device-picker">
        <span id="device"></span>
        <input id="local" type="file" disabled multiple />
      </label>
      <button hidden id="fallback"></button>
      <small id="hint"></small>
    </nav>
    <div id="list"></div>
    <div id="results"></div>
    <progress hidden></progress>
    <footer>
      <span role="status" id="status" aria-live="polite"></span>
      <button hidden id="resume"></button>
      <button id="start" disabled></button>
    </footer>
    <script>
      (() => {
        const $ = (id) => document.getElementById(id),
          bar = document.querySelector("progress");
        const es = /^es/i.test(window.openai?.locale || navigator.language),
          t = (en, sp) => (es ? sp : en);
        document.documentElement.lang = es ? "es" : "en";
        const labels = {
          stem: t("Stem", "Pista individual"),
          practice: t("Practice track", "Pista de ensayo"),
          pdf: "PDF",
          albumArt:t("Set or replace album art","Establecer o reemplazar portada"),
          zip: t("Stem ZIP", "ZIP de pistas"),
        };
        const states = {
          queued: t("Queued", "En cola"),
          downloading: t("Downloading", "Descargando"),
          extracting: t("Extracting", "Extrayendo"),
          staged: t("Ready", "Listo"),
          saved: t("Saved", "Guardado"),
          failed: t("Failed", "Error"),
        };
        for (const [id, label] of Object.entries({
          heading: t("Direct file import", "Importación directa de archivos"),
          keyLabel: t("Key", "Tonalidad"),
          library: t("ChatGPT files", "Archivos de ChatGPT"),
          fallback: t("Open in Epsilon", "Abrir en Epsilon"),
          device: t("Choose from device", "Elegir del dispositivo"),
          start: t("Import", "Importar"),
          resume: t("Check progress", "Ver progreso"),
        }))
          $(id).textContent = label;
        let target,
          selection = [],
          busy = false,
          current = null,
          results = [],
          initialized = false,
          seq = 1;
        const pending = new Map();
        const send = (payload) => parent.postMessage({ jsonrpc: "2.0", ...payload }, "*");
        async function call(name, args) {
          let result;
          if (!initialized && window.openai?.callTool) result = await window.openai.callTool(name, args);
          else
            result = await new Promise((resolve, reject) => {
              const id = ++seq;
              const timeout = setTimeout(() => {
                pending.delete(id);
                reject(new Error());
              }, 120000);
              pending.set(id, (msg) => {
                clearTimeout(timeout);
                msg.error ? reject(new Error()) : resolve(msg.result);
              });
              send({ id, method: "tools/call", params: { name, arguments: args } });
            });
          if (!result || result.isError) throw new Error();
          if (name==="prepare_widget_upload") return {...result.structuredContent,ticket:result._meta?.uploadTicket};
          if (result.structuredContent) return result.structuredContent;
          if (result.content?.[0]?.text) return JSON.parse(result.content[0].text);
          return result;
        }
        function status(message, failed = false) {
          $("status").textContent = message;
          $("status").className = failed ? "bad" : "";
        }
        function controls() {
          const host = window.openai;
          const urls = typeof host?.getFileDownloadUrl === "function";
          $("library").hidden = !urls || typeof host?.selectFiles !== "function";
          $("fallback").hidden = !(target?.songId || target?.padId);
          const locked = busy || !target || !!current;
          for (const id of ["key", "local", "library", "fallback"]) $(id).disabled = locked;
          $("start").disabled = locked || !selection.length;
          $("resume").hidden = busy || !current;
          $("hint").textContent =
 t(
                  "Flat ZIP of stems, audio files",
                  "ZIP de pistas sin carpetas, archivos de audio",
                ) + (target?.padId ? "" : t(", PDFs or one cover image (PNG, JPEG, WebP · 5 MB)", ", PDF o una portada (PNG, JPEG, WebP · 5 MB)"));
        }
        function render() {
          controls();
          $("list").replaceChildren();
          selection.forEach((f) => {
            const row = document.createElement("div");
            row.className = "row";
            const name = document.createElement("span");
            name.className = "name";
            name.textContent = f.name;
            const remove = document.createElement("button");
            remove.className = "remove";
            remove.textContent = "×";
            remove.disabled = busy || !!current;
            remove.setAttribute("aria-label", t("Remove ", "Quitar ") + f.name);
            remove.onclick = () => {
              selection = selection.filter((x) => x !== f);
              render();
            };
            row.append(name);
            if (["stem","practice"].includes(f.kind) && !target.padId && !f.zip) {
              const select = document.createElement("select");
              select.setAttribute("aria-label", f.name);
              for (const k of ["stem", "practice"]) select.add(new Option(labels[k], k));
              select.value = f.kind;
              select.disabled = busy || !!current;
              select.onchange = () => {
                f.kind = select.value;
              };
              row.append(select);
            } else {
              const tag = document.createElement("small");
              tag.textContent = labels[f.zip ? "zip" : f.kind];
              row.append(tag);
            }
            row.append(remove);
            $("list").append(row);
          });
        }
        function choose(files) {
          if (!files?.length) return;
          const next = [...selection];
          for (const file of files) {
            const local = file instanceof File;
            const name = (local ? file.name : file.fileName || file.file_name || "").trim();
            const id = local ? null : file.fileId || file.file_id;
            const ext = name.split(".").pop().toLowerCase();
            const cover=["png","jpg","jpeg","webp"].includes(ext);
            if(cover && (target.padId || next.some(f=>f.kind==="albumArt") || (local && file.size>5242880))){
              status(t("Choose one cover up to 5 MB for a song arrangement.","Elige una portada de hasta 5 MB para un arreglo."),true);
              return;
            }
            if (
              !name.includes(".") ||
              !cover && !["wav", "mp3", "flac", "m4a", "mp4", "ogg", "oga", "zip", "pdf"].includes(ext) ||
              (target.padId && ext === "pdf") ||
              (!local && !id)
            ) {
              status(
                t(
                  "Choose supported files with original filenames.",
                  "Elige archivos compatibles con sus nombres originales.",
                ),
                true,
              );
              return;
            }
            if (next.some((f) => f.name === name || (id && f.id === id))) continue;
            next.push({
              name,
              id,
              local: local ? file : null,
              zip: ext === "zip",
              kind:cover?"albumArt":
                ext === "pdf"
                  ? "pdf"
                  : ext === "zip" || target.kind !== "practice"
                    ? "stem"
                    : "practice",
            });
          }
          if (next.length > 64 || next.filter((f) => f.zip).length > 1) {
            status(
              t(
                "Choose up to 64 files including at most one ZIP.",
                "Elige hasta 64 archivos con un máximo de un ZIP.",
              ),
              true,
            );
            return;
          }
          selection = next;
          status("");
          render();
        }
        $("local").onchange = (e) => {
          choose(Array.from(e.target.files));
          e.target.value = "";
        };
        $("library").onclick = async () => {
          busy = true;
          render();
          try {
            choose(await window.openai.selectFiles());
          } catch {
            status(
              t(
                "Could not open the file library. Try your device.",
                "No se pudo abrir la biblioteca. Prueba con tu dispositivo.",
              ),
              true,
            );
          } finally {
            busy = false;
            render();
          }
        };
        function show(job) {
          $("results").replaceChildren();
          for (const f of [...results, ...(job?.files || [])]) {
            const row = document.createElement("div");
            row.className = "row";
            const name = document.createElement("span");
            name.textContent = f.name;
            name.className = "name";
            const detail = document.createElement("small");
            detail.textContent = f.error || [states[f.state], f.part].filter(Boolean).join(" · ");
            detail.className = f.error ? "bad" : f.state === "saved" ? "ok" : "";
            row.append(name, detail);
            $("results").append(row);
          }
          if (job) {
            const count = job.files.filter((f) =>
              ["saved", "failed", "staged"].includes(f.state),
            ).length;
            bar.max = job.total;
            if (count) bar.value = count;
            else bar.removeAttribute("value");
            status(count + " / " + job.total + " · " + (job.bytes / 1048576).toFixed(1) + " MiB");
          }
        }
        async function poll() {
          for (;;) {
            const job = await call("get_upload_status", { batchId: current });
            if (job.batchId !== current || !Array.isArray(job.files)) throw new Error();
            if(job.awaitingDevice){
              current=null;
              remember();
              throw new Error();
            }
            show(job);
            if (job.done) {
              results.push(...job.files);
              current = null;
              remember();
              return;
            }
            await new Promise((resolve) => setTimeout(resolve, 1800));
          }
        }
        function remember() {
          try {
            Promise.resolve(
              window.openai?.setWidgetState?.({
                owner: target.arrangementId || target.padId,
                key: $("key").value,
                batchId: current,
              }),
            ).catch(() => {});
          } catch {}
        }
        const endpoint="__EPSILON_UPLOAD__";
        let blocked=false;
        addEventListener("securitypolicyviolation",(event)=>{
          if(event.effectiveDirective==="connect-src") blocked=true;
        });
        async function checkConnection(){
          try {
            const result=await fetch(endpoint,{
              credentials:"omit",
              headers:{"Content-Type":"application/octet-stream","Authorization":"Bearer probe"},
              signal:AbortSignal.timeout(7000)
            });
            if(result.status===204) return;
          }catch{}
          if(busy||current||selection.length) return;
          status(t("This chat couldn’t connect directly. Open Epsilon to upload in your browser.","Este chat no pudo conectarse directamente. Abre Epsilon para subir archivos en tu navegador."),true);
        }
        $("fallback").onclick=()=>{
          const page=new URL("/songs",endpoint);
          if(target.padId){
            page.searchParams.set("tab","pads");
            page.searchParams.set("pad",target.padId);
          }else{
            page.pathname+="/"+encodeURIComponent(target.songId);
            page.searchParams.set("arrangement",target.arrangementId);
          }
          if((selection[0]?.kind||target.kind)!=="albumArt")page.searchParams.set("uploadKey",$("key").value);
          page.searchParams.set("uploadKind",selection[0]?.kind||target.kind);
          if(window.openai?.openExternal) window.openai.openExternal({href:page.href});
          else send({id:++seq,method:"ui/open-link",params:{url:page.href}});
        };
        function uploadDevice(file, permit) {
          return new Promise((resolve,reject)=>{
            const xhr=new XMLHttpRequest();
            xhr.open("POST",endpoint);
            xhr.setRequestHeader("Authorization","Bearer "+permit.batchId+"."+permit.ticket);
            xhr.setRequestHeader("Content-Type","application/octet-stream");
            xhr.responseType="json";
            xhr.upload.onprogress=e=>{
              bar.max=file.size;
              bar.value=e.loaded;
              status(e.loaded>=file.size?t("Processing ","Procesando ")+file.name:file.name+" · "+Math.floor(e.loaded*100/file.size)+"%");
            };
            xhr.onload=()=>xhr.status===200 && xhr.response?.batchId===permit.batchId ? resolve(xhr.response):reject(new Error(String(xhr.status)));
            xhr.onerror=xhr.onabort=()=>reject(new Error());
            xhr.send(file);
          });
        }
        async function run() {
          if (busy || !target) return;
          busy = true;
          render();
          bar.hidden = false;
          bar.removeAttribute("value");
          let issue;
          try {
            if (current) await poll();
            while (selection.length) {
              const first = selection[0];
              const dest = target.padId
                ? { padId: target.padId }
                : { arrangementId: target.arrangementId };
              const key = $("key").value;
              if(first.local){
                status(t("Preparing ","Preparando ")+first.name);
                issue=t("Refresh the Epsilon tools in ChatGPT and open a new import widget. Check your upload permission.","Actualiza las herramientas de Epsilon en ChatGPT y abre un nuevo importador. Revisa los permisos.");
                const permit=await call("prepare_widget_upload",{...dest,requestId:crypto.randomUUID(),musicalKey:key,kind:first.kind,filename:first.name,confirmed:true});
                if(!permit.batchId || !permit.ticket) throw new Error();
                issue=t("Direct upload interrupted. Check Songs before retrying.","Carga directa interrumpida. Revisa Canciones antes de volver a intentar.");
                let receipt;
                try {
                  receipt=await uploadDevice(first.local,permit);
                } catch(error) {
                  // A dropped response does not imply a failed upload. Check the
                  // grant-scoped receipt before allowing a second submission.
                  const check=await call("get_upload_status",{batchId:permit.batchId}).catch(()=>null);
                  const code=Number(error.message);
                  if(!check || check.batchId!==permit.batchId) {
                    selection.shift();
                    current=permit.batchId;
                    remember();
                    throw error;
                  }
                  if(check.awaitingDevice){
                    const reason=blocked?t("Widget network policy blocked the upload.","La política de red bloqueó la carga."):
                      code?"HTTP "+code+".":t("The browser could not reach the upload endpoint.","El navegador no pudo acceder al servidor de carga.");
                    issue=reason+" "+t("No file received. Open Epsilon and select the file again in key ","No se recibió el archivo. Abre Epsilon y selecciona el archivo de nuevo en la tonalidad ")+key+".";
                    throw error;
                  }
                  if(!check.done){
                    current=permit.batchId;
                    remember();
                    selection.shift();
                    await poll();
                    continue;
                  }
                  receipt=check;
                }
                results.push(...receipt.files);
                selection.shift();
                render();
                show();
                continue;
              }
              const group = selection.filter((f) => !f.local && f.kind === first.kind && f.zip === first.zip);
              const files=[];
              for (const f of group) {
                issue = t(
                  "ChatGPT could not provide a temporary link. Select the file again or upload directly in Songs.",
                  "ChatGPT no pudo proporcionar un enlace temporal. Vuelve a seleccionar el archivo o súbelo desde Canciones.",
                );
                const link = await window.openai.getFileDownloadUrl({ fileId: f.id });
                const url = link.downloadUrl || link.download_url;
                if (!url?.startsWith("https://")) throw new Error();
                files.push({ file_id: f.id, file_name: f.name, download_url: url });
              }
              const signature = JSON.stringify([key, first.kind, group.map((f) => f.id)]);
              if (first.signature !== signature) {
                first.signature = signature;
                first.requestId = crypto.randomUUID();
              }
              status(t("Starting import…", "Iniciando importación…"));
              issue = t(
                "Could not start the Epsilon import. Check upload permission and try again.",
                "No se pudo iniciar la importación en Epsilon. Revisa los permisos e inténtalo de nuevo.",
              );
              const job = await call("import_widget_files", {
                ...dest,
                requestId: first.requestId,
                musicalKey: key,
                kind: first.kind,
                files,
                confirmed: true,
              });
              if (!job.batchId) throw new Error();
              current = job.batchId;
              remember();
              selection = selection.filter((f) => !group.includes(f));
              render();
              show(job);
              await poll();
            }
            const failed = results.filter((f) => f.state === "failed").length;
            status(
              results.length -
                failed +
                t(" saved", " guardados") +
                (failed ? " · " + failed + t(" failed", " con errores") : ""),
              !!failed,
            );
          } catch {
            status(
              current
                ? t(
                    "Progress unavailable. Check again before resubmitting.",
                    "No hay progreso disponible. Vuelve a consultar antes de reenviar.",
                  )
                : issue || t("Could not transfer the file.", "No se pudo transferir el archivo."),
              true,
            );
          } finally {
            busy = false;
            bar.hidden = true;
            render();
          }
        }
        $("start").onclick = () => {
          results = [];
          show();
          run();
        };
        $("resume").onclick = run;
        function init(data) {
          if (!target && data?.widget === "open_device_import") {
            target = data;
            void checkConnection();
            $("title").textContent = data.title;
            $("arr").textContent = data.arrangement || "";
            const old = window.openai?.widgetState;
            const resume = old?.batchId && old.owner === (target.arrangementId || target.padId);
            const key = resume ? old.key : data.musicalKey;
            for (const k of new Set([...data.keys, key])) $("key").add(new Option(k, k));
            $("key").value = key;
            if (resume) {
              current = old.batchId;
              run();
            }
          }
          controls();
        }
        addEventListener("message", (e) => {
          if (e.source !== parent || e.data?.jsonrpc !== "2.0") return;
          const msg = e.data;
          if (msg.id === 1 && msg.result && !initialized) {
            initialized = true;
            send({ method: "ui/notifications/initialized", params: {} });
          }
          if (pending.has(msg.id)) {
            pending.get(msg.id)(msg);
            pending.delete(msg.id);
          }
          if (msg.method === "ui/notifications/tool-result") init(msg.params?.structuredContent);
        });
        addEventListener("openai:set_globals", () => init(window.openai?.toolOutput));
        new ResizeObserver(() =>
          send({
            method: "ui/notifications/size-changed",
            params: { height: document.body.offsetHeight },
          }),
        ).observe(document.body);
        send({
          id: 1,
          method: "ui/initialize",
          params: {
            protocolVersion: "2026-01-26",
            appInfo: { name: "epsilon-device-import", version: "7.0.0" },
            appCapabilities: {},
          },
        });
        init(window.openai?.toolOutput);
      })();
    </script>
  </body>
</html>`;
