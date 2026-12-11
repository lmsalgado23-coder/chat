import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const $ = (id) => document.getElementById(id);
const configurado = !SUPABASE_URL.includes('TU-PROYECTO') && !SUPABASE_KEY.includes('TU-LLAVE');
const sb = configurado ? createClient(SUPABASE_URL, SUPABASE_KEY) : null;

// Identidad del dispositivo: un id al azar que se guarda en este navegador.
// Sirve para saber cuáles mensajes son míos y para que quien envía una foto
// no pueda abrirla él mismo.
let autor = localStorage.getItem('chat.autor');
if (!autor) { autor = crypto.randomUUID(); localStorage.setItem('chat.autor', autor); }

let sala = null;      // hash sha256 del código
let nombre = '';
let canal = null;
const pintados = new Map(); // id → <li>

// ---------------------------------------------------------------- entrada
$('in-nombre').value = localStorage.getItem('chat.nombre') || '';
if (!configurado) $('aviso-config').hidden = false;

$('form-entrar').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!configurado) return;
  nombre = $('in-nombre').value.trim();
  const codigo = $('in-codigo').value;
  if (!nombre || codigo.length < 6) return;
  localStorage.setItem('chat.nombre', nombre);
  sala = await sha256('chat:' + codigo);
  sessionStorage.setItem('chat.sala', sala);
  sessionStorage.setItem('chat.titulo', codigo.slice(0, 2) + '•••');
  abrirSala();
});

// Si recarga la página, sigue en la misma sala (solo en esta pestaña).
if (configurado && sessionStorage.getItem('chat.sala') && localStorage.getItem('chat.nombre')) {
  sala = sessionStorage.getItem('chat.sala');
  nombre = localStorage.getItem('chat.nombre');
  abrirSala();
}

async function abrirSala() {
  $('entrada').hidden = true;
  $('chat').hidden = false;
  $('titulo-sala').textContent = 'Sala ' + (sessionStorage.getItem('chat.titulo') || '');
  $('lista').innerHTML = '';
  pintados.clear();

  canal = sb.channel('sala-' + sala.slice(0, 32), {
    config: { broadcast: { self: false }, presence: { key: autor } },
  });
  canal
    .on('broadcast', { event: 'mensaje' }, ({ payload }) => pintar(payload, true))
    .on('broadcast', { event: 'borrado' }, ({ payload }) => quitar(payload.id, payload.aviso))
    .on('broadcast', { event: 'vaciado' }, () => { $('lista').innerHTML = ''; pintados.clear(); toast('El chat se borró'); })
    .on('presence', { event: 'sync' }, actualizarEstado)
    .subscribe(async (st) => {
      if (st === 'SUBSCRIBED') {
        await canal.track({ nombre });
        cargar();                  // por si llegó algo mientras conectaba
      } else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT') {
        $('estado').textContent = 'sin conexión, reintentando…';
      }
    });
  await cargar();
}

async function cargar() {
  const { data, error } = await sb.rpc('chat_leer', { p_sala: sala });
  if (error) return toast('No se pudo leer el chat');
  const vivos = new Set(data.map((m) => m.id));
  // lo que ya no existe en la base (fotos vistas mientras estaba fuera) se quita
  for (const id of [...pintados.keys()]) if (!vivos.has(id)) quitar(id);
  data.forEach((m) => pintar(m, false));
  bajar(true);
}

function actualizarEstado() {
  const otros = Object.keys(canal.presenceState()).filter((k) => k !== autor);
  $('estado').textContent = otros.length
    ? 'en línea: ' + otros.map((k) => canal.presenceState()[k][0]?.nombre).join(', ')
    : 'nadie más conectado';
}

// Al volver a la pestaña o recuperar señal, se pone al día.
document.addEventListener('visibilitychange', () => { if (!document.hidden && sala) cargar(); });
window.addEventListener('online', () => sala && cargar());

$('btn-salir').addEventListener('click', async () => {
  if (canal) await sb.removeChannel(canal);
  canal = null; sala = null;
  sessionStorage.removeItem('chat.sala');
  $('in-codigo').value = '';
  $('chat').hidden = true;
  $('entrada').hidden = false;
});

$('btn-vaciar').addEventListener('click', async () => {
  if (!confirm('¿Borrar todo el chat para los dos? No se puede deshacer.')) return;
  const { error } = await sb.rpc('chat_vaciar', { p_sala: sala });
  if (error) return toast('No se pudo borrar');
  $('lista').innerHTML = ''; pintados.clear();
  canal.send({ type: 'broadcast', event: 'vaciado', payload: {} });
});

// ----------------------------------------------------------------- pintar
function pintar(m, nuevo) {
  if (pintados.has(m.id)) return;
  const mio = m.autor === autor;
  const li = document.createElement('li');
  li.className = 'msg' + (mio ? ' mio' : '') + (m.tipo === 'foto' ? ' foto' : '');
  li.dataset.id = m.id;

  const quien = document.createElement('span');
  quien.className = 'quien';
  quien.textContent = m.nombre;
  li.append(quien);

  if (m.tipo === 'foto') {
    if (mio) {
      li.append('📷 Foto enviada · sin abrir');
    } else {
      const b = document.createElement('button');
      b.textContent = '📷 Foto · toca para verla (solo una vez)';
      b.addEventListener('click', () => verFoto(m.id, b));
      li.append(b);
    }
  } else {
    li.append(document.createTextNode(m.texto));
  }

  const hora = document.createElement('span');
  hora.className = 'hora';
  hora.textContent = fecha(m.creado).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  li.append(hora);

  // mantener orden por fecha
  const lista = $('lista');
  const despues = [...lista.children].find((x) => pintados.get(x.dataset.id)?._t > +fecha(m.creado));
  li._t = +fecha(m.creado);
  despues ? lista.insertBefore(li, despues) : lista.append(li);
  pintados.set(m.id, li);
  if (nuevo) bajar(mio);
}

function quitar(id, aviso) {
  const li = pintados.get(id);
  if (!li) return;
  pintados.delete(id);
  const mio = li.classList.contains('mio');
  li.classList.add('saliendo');
  setTimeout(() => li.remove(), 260);
  if (aviso && mio) toast('Vieron tu foto. Ya se borró.');
}

function bajar(forzar) {
  const l = $('lista');
  const cerca = l.scrollHeight - l.scrollTop - l.clientHeight < 160;
  if (forzar || cerca) requestAnimationFrame(() => (l.scrollTop = l.scrollHeight));
}

// ----------------------------------------------------------------- enviar
const txt = $('in-texto');
txt.addEventListener('input', () => {
  txt.style.height = 'auto';
  txt.style.height = Math.min(txt.scrollHeight, 140) + 'px';
});
txt.addEventListener('keydown', (e) => {
  // Enter envía en computador; en celular Enter hace salto de línea.
  if (e.key === 'Enter' && !e.shiftKey && matchMedia('(pointer: fine)').matches) {
    e.preventDefault();
    $('form-enviar').requestSubmit();
  }
});

$('form-enviar').addEventListener('submit', async (e) => {
  e.preventDefault();
  const texto = txt.value.trim();
  if (!texto) return;
  txt.value = ''; txt.style.height = 'auto'; txt.focus();
  const { data, error } = await sb.rpc('chat_enviar', {
    p_sala: sala, p_autor: autor, p_nombre: nombre, p_texto: texto,
  });
  if (error) { txt.value = texto; return toast('No se envió. Revisa la conexión.'); }
  pintar(data, true);
  canal.send({ type: 'broadcast', event: 'mensaje', payload: data });
});

$('in-foto').addEventListener('change', async (e) => {
  const archivo = e.target.files[0];
  e.target.value = '';
  if (!archivo) return;
  toast('Enviando foto…');
  let datos;
  try { datos = await comprimir(archivo); }
  catch { return toast('No se pudo leer la imagen'); }
  const { data, error } = await sb.rpc('chat_enviar_foto', {
    p_sala: sala, p_autor: autor, p_nombre: nombre, p_datos: datos,
  });
  datos = null;
  if (error) return toast('No se envió la foto');
  pintar(data, true);
  // por el canal solo va el aviso, nunca la imagen
  canal.send({ type: 'broadcast', event: 'mensaje', payload: data });
  toast('Foto enviada. Se borra cuando la vean.');
});

// Reduce a máx 1600 px y JPEG 0.8 → normalmente 150–400 KB.
async function comprimir(archivo) {
  const img = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
  const max = 1600;
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k);
  c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  img.close();
  return c.toDataURL('image/jpeg', 0.8);
}

// ------------------------------------------------------- foto de una vez
const SEGUNDOS = 15;
let reloj = null;

async function verFoto(id, boton) {
  boton.disabled = true;
  boton.textContent = 'Abriendo…';
  const { data, error } = await sb.rpc('chat_ver_foto', { p_sala: sala, p_mensaje: id, p_autor: autor });
  if (error) { boton.disabled = false; boton.textContent = '📷 Foto · toca para verla (solo una vez)'; return toast('No se pudo abrir'); }

  // en la base ya no existe: se quita del chat de los dos
  quitar(id);
  canal.send({ type: 'broadcast', event: 'borrado', payload: { id, aviso: true } });
  if (!data) return toast('Esa foto ya fue vista');

  const img = new Image();
  img.onload = () => {
    const c = $('lienzo');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    img.src = '';
    $('visor').hidden = false;
    let quedan = SEGUNDOS;
    $('cuenta').textContent = `Se cierra en ${quedan} s`;
    reloj = setInterval(() => {
      quedan--;
      $('cuenta').textContent = `Se cierra en ${quedan} s`;
      if (quedan <= 0) cerrarVisor();
    }, 1000);
  };
  img.src = data;
}

function cerrarVisor() {
  clearInterval(reloj);
  const c = $('lienzo');
  c.getContext('2d').clearRect(0, 0, c.width, c.height);
  c.width = c.height = 0;          // suelta la imagen de memoria
  $('visor').hidden = true;
}
$('btn-cerrar-visor').addEventListener('click', cerrarVisor);
document.addEventListener('visibilitychange', () => { if (document.hidden && !$('visor').hidden) cerrarVisor(); });
$('visor').addEventListener('contextmenu', (e) => e.preventDefault());

// ------------------------------------------------------------------ util
// Postgres manda microsegundos (6 decimales); Safari no los entiende.
const fecha = (s) => new Date(String(s).replace(/(\.\d{3})\d+/, '$1'));

async function sha256(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

let tToast;
function toast(t) {
  const el = $('toast');
  el.textContent = t; el.hidden = false;
  clearTimeout(tToast);
  tToast = setTimeout(() => (el.hidden = true), 2600);
}
