// Configuración: reemplaza SOLO estos dos valores con los de tu proyecto.
const SUPABASE_URL = 'https://opmufcqiyxklriahenxm.supabase.co';
const SUPABASE_PUBLIC_KEY = 'sb_publishable_gnx26McleE21YUTE2QAx3w_p6sJy_SB';

const $ = (id) => document.getElementById(id);
const fichas = [...document.querySelectorAll('[data-ficha]')];
const ids = ['jack-hall', 'ovni'];
const guias = [...document.querySelectorAll('.guia')];
let db = null;
let usuario = null;
let registros = new Map();
let ocupado = false;
let cargado = false;
let versionSesion = 0;

// Navegación; únicamente se abren las guías disponibles.
for (const enlace of document.querySelectorAll('a.tarjeta')) {
    enlace.addEventListener('click', (evento) => {
        evento.preventDefault();
        const destino = $(enlace.hash.slice(1));
        guias.forEach(g => { g.hidden = g !== destino; });
        destino.scrollIntoView({behavior: 'smooth'});
    });
}
for (const boton of document.querySelectorAll('.proxima')) {
    boton.addEventListener('click', () => alert('Próximamente'));
}
for (const imagen of document.querySelectorAll('.imagen-ficha')) {
    const ocultar = () => { imagen.hidden = true; };
    imagen.addEventListener('error', ocultar);
    if (imagen.complete && imagen.naturalWidth === 0) ocultar();
}

// XSS: no se interpreta la información del usuario como HTML.
function mensajeCuenta(texto) { $('estado-cuenta').textContent = texto; }
function mensajeProgreso(texto) { $('estado-progreso').textContent = texto; }
function pintar() {
    let cantidad = 0;
    for (const ficha of fichas) {
        ficha.checked = registros.get(ficha.dataset.ficha) === true;
        ficha.disabled = !usuario || ocupado || !cargado;
        if (ficha.checked) cantidad++;
    }
    $('barra-progreso').value = cantidad;
    $('texto-progreso').textContent = `${cantidad} de 2 fichas completadas (${cantidad * 50}%)`;
    $('reiniciar').disabled = !usuario || ocupado || !cargado || registros.size === 0;
    $('form-cuenta').hidden = Boolean(usuario);
    $('entrar').disabled = !db || ocupado;
    $('registrar').disabled = !db || ocupado;
    $('salir').hidden = !usuario;
    $('salir').disabled = ocupado;
}

// READ: solo las filas del usuario; RLS también lo exige en el servidor.
async function consultarProgreso() {
    const uid = usuario.id;
    const {data, error} = await db.from('progreso').select('ficha, completado').eq('user_id', uid);
    if (error) throw error;
    if (!usuario || usuario.id !== uid) return;
    registros = new Map(data.map(fila => [fila.ficha, fila.completado]));
    cargado = true;
}

async function aplicarSesion(sesion) {
    const nuevoUsuario = sesion?.user ?? null;
    if (usuario?.id === nuevoUsuario?.id && cargado) return;
    const version = ++versionSesion;
    usuario = nuevoUsuario;
    registros.clear();
    cargado = false;
    pintar();
    if (!usuario) {
        mensajeCuenta('Inicia sesión o crea una cuenta.');
        mensajeProgreso('Inicia sesión para guardar tu progreso.');
        return;
    }
    mensajeCuenta('Sesión iniciada: ' + (usuario.email || 'Usuario'));
    mensajeProgreso('Consultando progreso...');
    try {
        await consultarProgreso();
        if (version === versionSesion) mensajeProgreso('Progreso sincronizado con Supabase.');
    } catch (error) {
        if (version === versionSesion) mensajeProgreso('No se pudo consultar el progreso: ' + error.message);
    } finally { pintar(); }
}

$('form-cuenta').addEventListener('submit', async (evento) => {
    evento.preventDefault();
    if (!db || ocupado || usuario) return;
    const registrar = evento.submitter?.id === 'registrar';
    const email = $('correo').value.trim();
    const password = $('contrasena').value;
    if (!$('form-cuenta').checkValidity()) return;
    ocupado = true;
    pintar();
    mensajeCuenta('Procesando...');
    try {
        const resultado = registrar
            ? await db.auth.signUp({email, password, options: {emailRedirectTo: location.origin + location.pathname}})
            : await db.auth.signInWithPassword({email, password});
        if (resultado.error) throw resultado.error;
        $('contrasena').value = '';
        if (resultado.data.session) await aplicarSesion(resultado.data.session);
        else mensajeCuenta('Revisa tu correo y confirma tu cuenta antes de iniciar sesión.');
    } catch (error) {
        mensajeCuenta('No se pudo completar la solicitud: ' + error.message);
    } finally { ocupado = false; pintar(); }
});

$('salir').addEventListener('click', async () => {
    if (!db || ocupado) return;
    ocupado = true; pintar();
    try {
        const {error} = await db.auth.signOut();
        if (error) throw error;
        await aplicarSesion(null);
    } catch (error) { mensajeCuenta('No se pudo cerrar sesión: ' + error.message); }
    finally { ocupado = false; pintar(); }
});

// CREATE + UPDATE: upsert atómico evita duplicados si dos solicitudes coinciden.
for (const ficha of fichas) {
    ficha.addEventListener('change', async () => {
        if (!usuario || ocupado || !cargado || !ids.includes(ficha.dataset.ficha)) { pintar(); return; }
        const id = ficha.dataset.ficha;
        const completado = ficha.checked;
        const uid = usuario.id;
        ocupado = true; pintar();
        mensajeProgreso('Guardando progreso...');
        try {
            const {error} = await db.from('progreso').upsert({user_id: uid, ficha: id, completado}, {onConflict: 'user_id,ficha'});
            if (error) throw error;
            if (usuario?.id === uid) {
                await consultarProgreso();
                mensajeProgreso('Progreso guardado correctamente.');
            }
        } catch (error) { mensajeProgreso('No se pudo guardar: ' + error.message); }
        finally { ocupado = false; pintar(); }
    });
}

// DELETE: borra únicamente el progreso de la cuenta autenticada.
$('reiniciar').addEventListener('click', async () => {
    if (!usuario || ocupado || !cargado || !confirm('¿Borrar todo tu progreso?')) return;
    const uid = usuario.id;
    ocupado = true; pintar();
    try {
        const {error} = await db.from('progreso').delete().eq('user_id', uid);
        if (error) throw error;
        if (usuario?.id === uid) {
            await consultarProgreso();
            mensajeProgreso('Progreso eliminado.');
        }
    } catch (error) { mensajeProgreso('No se pudo reiniciar: ' + error.message); }
    finally { ocupado = false; pintar(); }
});

async function iniciar() {
    pintar();
    if (SUPABASE_URL.includes('TU-PROYECTO') || SUPABASE_PUBLIC_KEY === 'TU_CLAVE_PUBLICA') {
        mensajeCuenta('Falta configurar la URL y clave pública de Supabase en script.js.');
        return;
    }
    if (!window.supabase) { mensajeCuenta('No se pudo cargar Supabase. Revisa tu conexión.'); return; }
    try {
        db = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLIC_KEY);
        // No realizar llamadas asíncronas de Supabase dentro del callback de Auth.
        db.auth.onAuthStateChange((_evento, sesion) => {
            setTimeout(() => { void aplicarSesion(sesion); }, 0);
        });
        const {data, error} = await db.auth.getSession();
        if (error) throw error;
        await aplicarSesion(data.session);
    } catch (error) { mensajeCuenta('Error de conexión: ' + error.message); }
    finally { pintar(); }
}
void iniciar();
