import 'dotenv/config';
import mongoose from 'mongoose';
import { createBot } from '@builderbot/bot';
import { MemoryDB as Database } from '@builderbot/bot';
import templates from './templates/index.js';
import { providerMeta, providerBaileys } from './provider/index.js';
import { config } from './config/index.js';
import Usuario from './models/usuario.js';
import PagoProcesado from './models/pagoProcesado.js';
import { iniciarCronVencimiento } from './jobs/cronPlanes.js';
import axios from 'axios';

const PORT = config.PORT;

// --------------------------------------------------
// 🔌 CONEXIÓN A MONGODB
// --------------------------------------------------
const connectDB = async () => {
  try {
    const uri = process.env.MONGO_URI;
    if (!uri) throw new Error('❌ No se encontró MONGO_URI en el archivo .env');
    await mongoose.connect(uri);
    console.log('✅ Conectado correctamente a MongoDB');
  } catch (error) {
    console.error('❌ Error al conectar a MongoDB:', error.message);
  }
};

// --------------------------------------------------
// VENCIMIENTO: 10 minutos (modo prueba)
// Para producción: fecha.setDate(fecha.getDate() + 30)
// --------------------------------------------------
// const calcularVencimiento = () => {
//   const fecha = new Date();
//   fecha.setMinutes(fecha.getMinutes() + 10);
//   return fecha;
// };

const calcularVencimiento = () => {
  const fecha = new Date();
  const dias = parseFloat(process.env.VENCIMIENTO_DIAS ?? '30');
  fecha.setMinutes(fecha.getMinutes() + dias * 24 * 60);
  return fecha;
};

const PLANES_VALIDOS = ['basico', 'pro'];

// --------------------------------------------------
// HELPER: parsear query string manualmente
// --------------------------------------------------
const getQueryParams = (url = '') => {
  const params = {};
  const idx = url.indexOf('?');
  if (idx === -1) return params;
  const qs = url.slice(idx + 1);
  for (const part of qs.split('&')) {
    const [k, v] = part.split('=');
    if (k) params[decodeURIComponent(k)] = decodeURIComponent(v || '');
  }
  return params;
};

// --------------------------------------------------
// HELPER: parsear body JSON
// Soporta req.body ya parseado (algunos frameworks lo hacen)
// y también el stream crudo, con timeout de seguridad
// --------------------------------------------------
const parseBody = (req) =>
  new Promise((resolve) => {
    // Si el framework ya parseó el body, usarlo directamente
    if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
      return resolve(req.body);
    }

    // Leer el stream con timeout de seguridad de 3 segundos
    let data = '';
    let resolved = false;

    const done = (result) => {
      if (!resolved) {
        resolved = true;
        clearTimeout(timer);
        resolve(result);
      }
    };

    const timer = setTimeout(() => {
      console.warn('⚠️ parseBody timeout — body vacío o stream ya consumido');
      done({});
    }, 3000);

    try {
      req.on('data', (chunk) => (data += chunk));
      req.on('end', () => {
        try { done(data ? JSON.parse(data) : {}); }
        catch { done({}); }
      });
      req.on('error', () => done({}));
    } catch (err) {
      console.warn('⚠️ parseBody error al escuchar stream:', err.message);
      done({});
    }
  });

// --------------------------------------------------
// HELPER: página HTML con auto-redirect a WhatsApp
// --------------------------------------------------
const htmlPage = ({ titulo, emoji, color, bg, mensaje, waMsg }) => {
  const waNumber = process.env.WA_NUMBER;
  const waUrl = `https://wa.me/${waNumber}?text=${encodeURIComponent(waMsg)}`;
  return `<html>
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>${titulo}</title>
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
          background: ${bg};
          min-height: 100vh;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 20px;
        }
        .card {
          background: white;
          border-radius: 16px;
          padding: 40px 32px;
          max-width: 420px;
          width: 100%;
          text-align: center;
          box-shadow: 0 4px 24px rgba(0,0,0,0.08);
        }
        .icon { font-size: 3rem; margin-bottom: 16px; }
        h1 { color: ${color}; font-size: 1.5rem; margin-bottom: 8px; }
        p { color: #666; font-size: 0.95rem; margin-bottom: 28px; line-height: 1.5; }
        .btn {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          background: #25D366;
          color: white;
          text-decoration: none;
          padding: 14px 28px;
          border-radius: 50px;
          font-size: 1rem;
          font-weight: 600;
        }
        .countdown { margin-top: 16px; font-size: 0.82rem; color: #aaa; }
      </style>
      <script>
        let t = 4;
        const waUrl = "${waUrl}";
        function tick() {
          const el = document.getElementById('cnt');
          if (el) el.textContent = t;
          if (t <= 0) { window.location.href = waUrl; return; }
          t--;
          setTimeout(tick, 1000);
        }
        window.onload = tick;
      </script>
    </head>
    <body>
      <div class="card">
        <div class="icon">${emoji}</div>
        <h1>${titulo}</h1>
        <p>${mensaje}</p>
        <a class="btn" href="${waUrl}">🟢 Ir a WhatsApp ahora</a>
        <p class="countdown">Redirigiendo en <span id="cnt">4</span> segundos...</p>
      </div>
    </body>
  </html>`;
};

// --------------------------------------------------
// 🚀 MAIN
// --------------------------------------------------
const main = async () => {
  await connectDB();

  const adapterFlow = templates;
  let adapterProvider;

  if (config.provider === 'meta') {
    adapterProvider = providerMeta;
  } else if (config.provider === 'baileys') {
    adapterProvider = providerBaileys;
  } else {
    console.log('❌ ERROR: Falta agregar un provider al .env');
    return;
  }

  const adapterDB = new Database();

  const { httpServer, provider } = await createBot({
    flow: adapterFlow,
    provider: adapterProvider,
    database: adapterDB,
  });

  // GET /test — verificar que el servidor responde
  provider.server.get('/test', (req, res) => {
    console.log('✅ /test llamado');
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('Bot + Webhook funcionando ✅');
  });

  // --------------------------------------------------
  // ✅ POST /webhook/mp
  //
  // MP usa DOS formatos distintos:
  //
  // FORMATO NUEVO (type/data):
  //   body: { type: "payment", data: { id: "123" } }
  //
  // FORMATO VIEJO (topic/resource):
  //   query: ?id=123&topic=payment
  //   body:  { resource: "123", topic: "payment" }
  // --------------------------------------------------
  provider.server.post('/webhook/mp', async (req, res) => {
    // Responder 200 inmediatamente para que MP no reintente
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('OK');

    try {
      const query = getQueryParams(req.url);

      // Intentar obtener el body — con soporte para req.body ya parseado
      let body = {};
      if (req.body && typeof req.body === 'object') {
        body = req.body;
        console.log('📦 Body desde req.body (ya parseado por el framework)');
      } else {
        body = await parseBody(req);
        console.log('📦 Body desde stream raw');
      }

      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
      console.log('📩 WEBHOOK MP recibido');
      console.log('🔗 URL:', req.url);
      console.log('📦 Query:', JSON.stringify(query));
      console.log('📦 Body:', JSON.stringify(body));
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

      // ── Detectar el tipo/topic ──
      const type = body.type || body.topic || query['topic'] || query['type'];

      // ── Detectar el ID del pago ──
      const dataId = body?.data?.id || body.resource || query['id'] || query['data.id'];

      console.log(`🔎 Tipo detectado: ${type} | ID detectado: ${dataId}`);

      if (type !== 'payment') {
        console.log(`ℹ️ Ignorando webhook tipo: ${type}`);
        return;
      }

      if (!dataId) {
        console.warn('⚠️ No se encontró el ID del pago');
        return;
      }

      // ── Deduplicación en MongoDB: sobrevive reinicios del bot ──
      const yaProcessado = await PagoProcesado.findOne({ pagoId: String(dataId) });
      if (yaProcessado) {
        console.log(`⚠️ Pago ${dataId} ya fue procesado, ignorando duplicado.`);
        return;
      }
      // Registrar antes de procesar para bloquear reintentos concurrentes
      try {
        await PagoProcesado.create({ pagoId: String(dataId) });
      } catch (dupErr) {
        // Si otro proceso ya lo insertó al mismo tiempo, ignorar
        console.log(`⚠️ Pago ${dataId} ya registrado por otro proceso, ignorando.`);
        return;
      }

      console.log(`🔍 Consultando pago ID: ${dataId}`);

      const mpResponse = await axios.get(
        `https://api.mercadopago.com/v1/payments/${dataId}`,
        { headers: { Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}` } }
      );

      const payment = mpResponse.data;
      console.log(`💳 Estado: ${payment.status} | ref: ${payment.external_reference}`);

      if (payment.status !== 'approved') {
        console.log(`ℹ️ Pago no aprobado (${payment.status}), ignorando.`);
        return;
      }

      // external_reference = "basico__5491112345678"
      const [plan, telefono] = (payment.external_reference || '').split('__');

      if (!PLANES_VALIDOS.includes(plan) || !telefono) {
        console.warn('⚠️ external_reference inválido:', payment.external_reference);
        return;
      }

      const vencimiento = calcularVencimiento();

      await Usuario.findOneAndUpdate(
        { telefono },
        { plan, minutosUsados: 0, fechaVencimiento: vencimiento },
        { upsert: true }
      );

      console.log(`✅ Plan "${plan}" activado para ${telefono} — vence: ${vencimiento.toLocaleString('es-AR')}`);

      // ✅ Notificar al usuario por WhatsApp
      const nombrePlan = plan === 'basico' ? 'Básico' : 'Pro';
      const minutos = plan === 'basico' ? 60 : 200;
      const maxPorAudio = plan === 'basico' ? 10 : 20;

      try {
        await provider.sendMessage(
          `${telefono}@s.whatsapp.net`,
          `✅ *¡Tu plan fue activado!*\n\n` +
          `🎙️ Plan *${nombrePlan}*\n` +
          `📊 Minutos disponibles: *${minutos} min/mes*\n` +
          `⏱️ Máximo por audio: *${maxPorAudio} min*\n\n` +
          `Ya podés mandarme audios para transcribir 👇`,
          {}
        );
        console.log(`📲 Notificación enviada a ${telefono}`);
      } catch (notifErr) {
        console.error('⚠️ No se pudo notificar al usuario:', notifErr.message);
      }

    } catch (err) {
      console.error('❌ Error en webhook MP:', err.message);
    }
  });

  // --------------------------------------------------
  // Páginas de redirección con auto-redirect a WhatsApp
  // --------------------------------------------------
  provider.server.get('/pago/exito', (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(htmlPage({
      titulo: '¡Pago exitoso!',
      emoji: '✅',
      color: '#16a34a',
      bg: '#f0fdf4',
      mensaje: 'Tu plan fue activado. En unos segundos el bot te confirma por WhatsApp.',
      waMsg: '✅ ¡Acabo de pagar! ¿Mi plan ya está activo?'
    }));
  });

  provider.server.get('/pago/fallo', (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(htmlPage({
      titulo: 'El pago falló',
      emoji: '❌',
      color: '#dc2626',
      bg: '#fef2f2',
      mensaje: 'Hubo un problema con el pago. Podés intentarlo de nuevo desde WhatsApp.',
      waMsg: '❌ Tuve un problema con el pago. ¿Me podés ayudar?'
    }));
  });

  provider.server.get('/pago/pendiente', (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(htmlPage({
      titulo: 'Pago pendiente',  
      emoji: '⏳',
      color: '#d97706',
      bg: '#fffbeb',
      mensaje: 'Tu pago está en proceso. Cuando se acredite, el bot te avisa por WhatsApp.',
      waMsg: '⏳ Mi pago quedó pendiente. ¿Cuándo se activa el plan?'
    }));
  });

  httpServer(+PORT);
  iniciarCronVencimiento(provider);
  console.log(`🤖 Bot + Webhook corriendo en el puerto ${PORT}`);
  console.log(`🔗 Webhook URL: ${process.env.MP_WEBHOOK_URL}`);
};

main();


// import 'dotenv/config';
// import mongoose from 'mongoose';
// import { createBot } from '@builderbot/bot';
// import { MemoryDB as Database } from '@builderbot/bot';
// import templates from './templates/index.js';
// import { providerMeta, providerBaileys } from './provider/index.js';
// import { config } from './config/index.js';
// import Usuario from './models/usuario.js';
// import axios from 'axios';

// const PORT = config.PORT;

// // --------------------------------------------------
// // 🔌 CONEXIÓN A MONGODB
// // --------------------------------------------------
// const connectDB = async () => {
//   try {
//     const uri = process.env.MONGO_URI;
//     if (!uri) throw new Error('❌ No se encontró MONGO_URI en el archivo .env');
//     await mongoose.connect(uri);
//     console.log('✅ Conectado correctamente a MongoDB');
//   } catch (error) {
//     console.error('❌ Error al conectar a MongoDB:', error.message);
//   }
// };

// // --------------------------------------------------
// // VENCIMIENTO: 10 minutos (modo prueba)
// // Para producción: fecha.setDate(fecha.getDate() + 30)
// // --------------------------------------------------
// const calcularVencimiento = () => {
//   const fecha = new Date();
//   fecha.setMinutes(fecha.getMinutes() + 10);
//   return fecha;
// };

// const PLANES_VALIDOS = ['basico', 'pro'];

// // --------------------------------------------------
// // DEDUPLICACIÓN: evitar procesar el mismo pago dos veces
// // Se guarda en memoria (suficiente para evitar el doble disparo de MP)
// // --------------------------------------------------
// const pagosYaProcesados = new Set();

// // --------------------------------------------------
// // HELPER: parsear query string manualmente
// // --------------------------------------------------
// const getQueryParams = (url = '') => {
//   const params = {};
//   const idx = url.indexOf('?');
//   if (idx === -1) return params;
//   const qs = url.slice(idx + 1);
//   for (const part of qs.split('&')) {
//     const [k, v] = part.split('=');
//     if (k) params[decodeURIComponent(k)] = decodeURIComponent(v || '');
//   }
//   return params;
// };

// // --------------------------------------------------
// // HELPER: parsear body JSON
// // Soporta req.body ya parseado (algunos frameworks lo hacen)
// // y también el stream crudo, con timeout de seguridad
// // --------------------------------------------------
// const parseBody = (req) =>
//   new Promise((resolve) => {
//     // Si el framework ya parseó el body, usarlo directamente
//     if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
//       return resolve(req.body);
//     }

//     // Leer el stream con timeout de seguridad de 3 segundos
//     let data = '';
//     let resolved = false;

//     const done = (result) => {
//       if (!resolved) {
//         resolved = true;
//         clearTimeout(timer);
//         resolve(result);
//       }
//     };

//     const timer = setTimeout(() => {
//       console.warn('⚠️ parseBody timeout — body vacío o stream ya consumido');
//       done({});
//     }, 3000);

//     try {
//       req.on('data', (chunk) => (data += chunk));
//       req.on('end', () => {
//         try { done(data ? JSON.parse(data) : {}); }
//         catch { done({}); }
//       });
//       req.on('error', () => done({}));
//     } catch (err) {
//       console.warn('⚠️ parseBody error al escuchar stream:', err.message);
//       done({});
//     }
//   });

// // --------------------------------------------------
// // HELPER: página HTML con auto-redirect a WhatsApp
// // --------------------------------------------------
// const htmlPage = ({ titulo, emoji, color, bg, mensaje, waMsg }) => {
//   const waNumber = process.env.WA_NUMBER;
//   const waUrl = `https://wa.me/${waNumber}?text=${encodeURIComponent(waMsg)}`;
//   return `<html>
//     <head>
//       <meta charset="UTF-8">
//       <meta name="viewport" content="width=device-width, initial-scale=1.0">
//       <title>${titulo}</title>
//       <style>
//         * { box-sizing: border-box; margin: 0; padding: 0; }
//         body {
//           font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
//           background: ${bg};
//           min-height: 100vh;
//           display: flex;
//           align-items: center;
//           justify-content: center;
//           padding: 20px;
//         }
//         .card {
//           background: white;
//           border-radius: 16px;
//           padding: 40px 32px;
//           max-width: 420px;
//           width: 100%;
//           text-align: center;
//           box-shadow: 0 4px 24px rgba(0,0,0,0.08);
//         }
//         .icon { font-size: 3rem; margin-bottom: 16px; }
//         h1 { color: ${color}; font-size: 1.5rem; margin-bottom: 8px; }
//         p { color: #666; font-size: 0.95rem; margin-bottom: 28px; line-height: 1.5; }
//         .btn {
//           display: inline-flex;
//           align-items: center;
//           gap: 8px;
//           background: #25D366;
//           color: white;
//           text-decoration: none;
//           padding: 14px 28px;
//           border-radius: 50px;
//           font-size: 1rem;
//           font-weight: 600;
//         }
//         .countdown { margin-top: 16px; font-size: 0.82rem; color: #aaa; }
//       </style>
//       <script>
//         let t = 4;
//         const waUrl = "${waUrl}";
//         function tick() {
//           const el = document.getElementById('cnt');
//           if (el) el.textContent = t;
//           if (t <= 0) { window.location.href = waUrl; return; }
//           t--;
//           setTimeout(tick, 1000);
//         }
//         window.onload = tick;
//       </script>
//     </head>
//     <body>
//       <div class="card">
//         <div class="icon">${emoji}</div>
//         <h1>${titulo}</h1>
//         <p>${mensaje}</p>
//         <a class="btn" href="${waUrl}">🟢 Ir a WhatsApp ahora</a>
//         <p class="countdown">Redirigiendo en <span id="cnt">4</span> segundos...</p>
//       </div>
//     </body>
//   </html>`;
// };

// // --------------------------------------------------
// // 🚀 MAIN
// // --------------------------------------------------
// const main = async () => {
//   await connectDB();

//   const adapterFlow = templates;
//   let adapterProvider;

//   if (config.provider === 'meta') {
//     adapterProvider = providerMeta;
//   } else if (config.provider === 'baileys') {
//     adapterProvider = providerBaileys;
//   } else {
//     console.log('❌ ERROR: Falta agregar un provider al .env');
//     return;
//   }

//   const adapterDB = new Database();

//   const { httpServer, provider } = await createBot({
//     flow: adapterFlow,
//     provider: adapterProvider,
//     database: adapterDB,
//   });

//   // GET /test — verificar que el servidor responde
//   provider.server.get('/test', (req, res) => {
//     console.log('✅ /test llamado');
//     res.writeHead(200, { 'Content-Type': 'text/plain' });
//     res.end('Bot + Webhook funcionando ✅');
//   });

//   // --------------------------------------------------
//   // ✅ POST /webhook/mp
//   //
//   // MP usa DOS formatos distintos:
//   //
//   // FORMATO NUEVO (type/data):
//   //   body: { type: "payment", data: { id: "123" } }
//   //
//   // FORMATO VIEJO (topic/resource):
//   //   query: ?id=123&topic=payment
//   //   body:  { resource: "123", topic: "payment" }
//   // --------------------------------------------------
//   provider.server.post('/webhook/mp', async (req, res) => {
//     // Responder 200 inmediatamente para que MP no reintente
//     res.writeHead(200, { 'Content-Type': 'text/plain' });
//     res.end('OK');

//     try {
//       const query = getQueryParams(req.url);

//       // Intentar obtener el body — con soporte para req.body ya parseado
//       let body = {};
//       if (req.body && typeof req.body === 'object') {
//         body = req.body;
//         console.log('📦 Body desde req.body (ya parseado por el framework)');
//       } else {
//         body = await parseBody(req);
//         console.log('📦 Body desde stream raw');
//       }

//       console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
//       console.log('📩 WEBHOOK MP recibido');
//       console.log('🔗 URL:', req.url);
//       console.log('📦 Query:', JSON.stringify(query));
//       console.log('📦 Body:', JSON.stringify(body));
//       console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

//       // ── Detectar el tipo/topic ──
//       const type = body.type || body.topic || query['topic'] || query['type'];

//       // ── Detectar el ID del pago ──
//       const dataId = body?.data?.id || body.resource || query['id'] || query['data.id'];

//       console.log(`🔎 Tipo detectado: ${type} | ID detectado: ${dataId}`);

//       if (type !== 'payment') {
//         console.log(`ℹ️ Ignorando webhook tipo: ${type}`);
//         return;
//       }

//       if (!dataId) {
//         console.warn('⚠️ No se encontró el ID del pago');
//         return;
//       }

//       // ── Deduplicación: ignorar si ya procesamos este pago ──
//       if (pagosYaProcesados.has(String(dataId))) {
//         console.log(`⚠️ Pago ${dataId} ya fue procesado, ignorando duplicado.`);
//         return;
//       }
//       pagosYaProcesados.add(String(dataId));
//       // Limpiar después de 10 minutos para no acumular memoria
//       setTimeout(() => pagosYaProcesados.delete(String(dataId)), 10 * 60 * 1000);

//       console.log(`🔍 Consultando pago ID: ${dataId}`);

//       const mpResponse = await axios.get(
//         `https://api.mercadopago.com/v1/payments/${dataId}`,
//         { headers: { Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}` } }
//       );

//       const payment = mpResponse.data;
//       console.log(`💳 Estado: ${payment.status} | ref: ${payment.external_reference}`);

//       if (payment.status !== 'approved') {
//         console.log(`ℹ️ Pago no aprobado (${payment.status}), ignorando.`);
//         return;
//       }

//       // external_reference = "basico__5491112345678"
//       const [plan, telefono] = (payment.external_reference || '').split('__');

//       if (!PLANES_VALIDOS.includes(plan) || !telefono) {
//         console.warn('⚠️ external_reference inválido:', payment.external_reference);
//         return;
//       }

//       const vencimiento = calcularVencimiento();

//       await Usuario.findOneAndUpdate(
//         { telefono },
//         { plan, minutosUsados: 0, fechaVencimiento: vencimiento },
//         { upsert: true }
//       );

//       console.log(`✅ Plan "${plan}" activado para ${telefono} — vence: ${vencimiento.toLocaleString('es-AR')}`);

//       // ✅ Notificar al usuario por WhatsApp
//       const nombrePlan = plan === 'basico' ? 'Básico' : 'Pro';
//       const minutos = plan === 'basico' ? 60 : 200;
//       const maxPorAudio = plan === 'basico' ? 10 : 20;

//       try {
//         await provider.sendMessage(
//           `${telefono}@s.whatsapp.net`,
//           `✅ *¡Tu plan fue activado!*\n\n` +
//           `🎙️ Plan *${nombrePlan}*\n` +
//           `📊 Minutos disponibles: *${minutos} min/mes*\n` +
//           `⏱️ Máximo por audio: *${maxPorAudio} min*\n\n` +
//           `Ya podés mandarme audios para transcribir 👇`,
//           {}
//         );
//         console.log(`📲 Notificación enviada a ${telefono}`);
//       } catch (notifErr) {
//         console.error('⚠️ No se pudo notificar al usuario:', notifErr.message);
//       }

//     } catch (err) {
//       console.error('❌ Error en webhook MP:', err.message);
//     }
//   });

//   // --------------------------------------------------
//   // Páginas de redirección con auto-redirect a WhatsApp
//   // --------------------------------------------------
//   provider.server.get('/pago/exito', (req, res) => {
//     res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
//     res.end(htmlPage({
//       titulo: '¡Pago exitoso!',
//       emoji: '✅',
//       color: '#16a34a',
//       bg: '#f0fdf4',
//       mensaje: 'Tu plan fue activado. En unos segundos el bot te confirma por WhatsApp.',
//       waMsg: '✅ ¡Acabo de pagar! ¿Mi plan ya está activo?'
//     }));
//   });

//   provider.server.get('/pago/fallo', (req, res) => {
//     res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
//     res.end(htmlPage({
//       titulo: 'El pago falló',
//       emoji: '❌',
//       color: '#dc2626',
//       bg: '#fef2f2',
//       mensaje: 'Hubo un problema con el pago. Podés intentarlo de nuevo desde WhatsApp.',
//       waMsg: '❌ Tuve un problema con el pago. ¿Me podés ayudar?'
//     }));
//   });

//   provider.server.get('/pago/pendiente', (req, res) => {
//     res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
//     res.end(htmlPage({
//       titulo: 'Pago pendiente',
//       emoji: '⏳',
//       color: '#d97706',
//       bg: '#fffbeb',
//       mensaje: 'Tu pago está en proceso. Cuando se acredite, el bot te avisa por WhatsApp.',
//       waMsg: '⏳ Mi pago quedó pendiente. ¿Cuándo se activa el plan?'
//     }));
//   });

//   httpServer(+PORT);
//   console.log(`🤖 Bot + Webhook corriendo en el puerto ${PORT}`);
//   console.log(`🔗 Webhook URL: ${process.env.MP_WEBHOOK_URL}`);
// };

// main();
