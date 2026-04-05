import { addKeyword, EVENTS } from '@builderbot/bot';
import axios from 'axios';
import fs from 'fs';
import path from 'path';
import FormData from 'form-data';
import ffprobe from 'ffprobe';
import ffprobeStatic from 'ffprobe-static';
import Audio from '../models/audio.js';
import Usuario, { PLANES } from '../models/usuario.js';
import { config } from '../config/index.js';
import { crearLinkPago } from '../utils/mercadopago.js';
 
// --------------------------------------------------
// DESCARGAR AUDIO DESDE META
// --------------------------------------------------
const downloadAudio = async (mediaId) => {
  const mediaResponse = await axios.get(
    `https://graph.facebook.com/${config.version}/${mediaId}`,
    { headers: { Authorization: `Bearer ${config.jwtToken}` } }
  );
  const fileUrl = mediaResponse.data.url;
  const audioResponse = await axios.get(fileUrl, {
    responseType: 'arraybuffer',
    headers: { Authorization: `Bearer ${config.jwtToken}` }
  });
  const tempPath = path.resolve(`./temp_${mediaId}.ogg`);
  fs.writeFileSync(tempPath, audioResponse.data);
  return tempPath;
};
 
// --------------------------------------------------
// OBTENER DURACION DEL AUDIO EN MINUTOS
// --------------------------------------------------
const obtenerDuracionMinutos = async (filePath) => {
  try {
    const info = await ffprobe(filePath, { path: ffprobeStatic.path });
    const duracionSegundos = info?.streams?.[0]?.duration ?? 0;
    return duracionSegundos / 60;
  } catch (err) {
    console.error('⚠️ No se pudo obtener la duración del audio:', err.message);
    return 0;
  }
};
 
// --------------------------------------------------
// TRANSCRIBIR CON WHISPER
// --------------------------------------------------
const transcribirAudio = async (filePath) => {
  const formData = new FormData();
  formData.append('file', fs.createReadStream(filePath), {
    filename: 'audio.ogg',
    contentType: 'audio/ogg'
  });
  formData.append('model', 'whisper-1');
  //formData.append('language', 'es');
  formData.append('prompt', 'Transcripción en español rioplatense argentino. El audio puede contener lunfardo, nombres propios y términos coloquiales.');
  const response = await axios.post(
    'https://api.openai.com/v1/audio/transcriptions',
    formData,
    { headers: { ...formData.getHeaders(), Authorization: `Bearer ${config.openai_apikey}` } }
  );
  return response.data.text;
};
 
// --------------------------------------------------
// RESUMIR CON CHATGPT
// --------------------------------------------------
const resumirTexto = async (texto) => {
  const response = await axios.post(
    'https://api.openai.com/v1/chat/completions',
    {
      model: 'gpt-4o-mini',
      messages: [
        {
          role: 'system',
          content: `Sos un asistente que resume textos de forma clara y concisa en español rioplatense.
Hacé un resumen en 3 o 4 líneas destacando los puntos más importantes.
Solo devolvé el resumen, sin explicaciones ni introducciones.`
        },
        { role: 'user', content: texto }
      ],
      temperature: 0.3
    },
    { headers: { Authorization: `Bearer ${config.openai_apikey}`, 'Content-Type': 'application/json' } }
  );
  return response.data.choices[0].message.content;
};
 
// --------------------------------------------------
// HELPER: menu desplegable de planes
// --------------------------------------------------
const enviarMenuPlanes = (telefono, ctxFn, textoBody = null) => {
  return ctxFn.provider.sendList(telefono, {
    header: { type: 'text', text: '🎙️ Transcripción de Audios' },
    body: {
      text: textoBody ||
        `💎 *Planes disponibles*\n\nElegí el plan que mejor se adapte a tus necesidades:`
    },
    footer: { text: 'Seleccioná una opción' },
    action: {
      button: 'Ver planes',
      sections: [
        {
          title: '💳 Planes de suscripción',
          rows: [
            {
              id: 'plan_basico',
              title: '⭐ Básico — $2.500/mes',
              description: '60 min/mes · Máx. 10 min por audio'
            },
            {
              id: 'plan_pro',
              title: '🚀 Pro — $5.000/mes',
              description: '200 min/mes · Máx. 20 min por audio'
            }
          ]
        }
      ]
    }
  });
};
 
// --------------------------------------------------
// HELPER: generar y enviar link de pago
// --------------------------------------------------
const enviarLinkPago = async (telefono, plan, ctxFn) => {
  try {
    const { linkPago, precio } = await crearLinkPago({ telefono, plan });
    const nombrePlan = plan === 'basico' ? 'Básico' : 'Pro';
    return ctxFn.flowDynamic([{
      body:
        `✅ *Plan ${nombrePlan} — $${precio.toLocaleString('es-AR')}/mes*\n\n` +
        `Para activarlo, completá el pago:\n` +
        `👉 ${linkPago}\n\n` +
        `Una vez acreditado, tu plan se activa automáticamente 🚀`
    }]);
  } catch (err) {
    console.error('❌ Error creando link de pago:', err.message);
    return ctxFn.flowDynamic([{
      body: '⚠️ Hubo un error al generar el link de pago. Intentá de nuevo.'
    }]);
  }
};
 
// --------------------------------------------------
// NOTIFICACIONES AUTOMATICAS DE CREDITO
// Se llama despues de cada transcripcion exitosa en planes pagos
// --------------------------------------------------
const notificarCredito = async (usuario, ctxFn) => {
  if (usuario.plan === 'free') return;
 
  const plan = PLANES[usuario.plan];
  const minutosUsados = usuario.minutosUsados;
  const minutosMax = plan.minutosMax;
  const minutosRestantes = minutosMax - minutosUsados;
  const porcentajeUsado = (minutosUsados / minutosMax) * 100;
  const telefono = usuario.telefono;
 
  // Sin minutos
  if (minutosRestantes <= 0) {
    if (usuario.plan === 'basico') {
      try {
        const { linkPago } = await crearLinkPago({ telefono, plan: 'pro' });
        await ctxFn.flowDynamic([{
          body:
            `⛔ *Usaste todos tus minutos del mes.*\n\n` +
            `¿Querés seguir transcribiendo? Hacé un upgrade al *Plan Pro* y conseguís *200 min/mes*:\n` +
            `👉 ${linkPago}\n\n` +
            `O si preferís renovar el Plan Básico, seleccioná la opción del menú.`
        }]);
      } catch (err) {
        console.error('❌ Error generando link upgrade Pro:', err.message);
      }
    } else {
      try {
        const { linkPago } = await crearLinkPago({ telefono, plan: 'pro' });
        await ctxFn.flowDynamic([{
          body:
            `⛔ *Usaste todos tus minutos del mes.*\n\n` +
            `Renová el Plan Pro para seguir transcribiendo:\n` +
            `👉 ${linkPago}`
        }]);
      } catch (err) {
        console.error('❌ Error generando link renovación Pro:', err.message);
      }
    }
    return;
  }
 
  // Al 80% - aviso urgente
  if (porcentajeUsado >= 80) {
    await ctxFn.flowDynamic([{
      body:
        `⚠️ *Estás usando el ${Math.round(porcentajeUsado)}% de tus minutos.*\n\n` +
        `Te quedan solo *${Math.floor(minutosRestantes)} minutos* este mes.\n` +
        `Cuando se agoten, podés renovar o hacer upgrade a un plan mayor.`
    }]);
    return;
  }
 
  // Al 50% - aviso informativo
  if (porcentajeUsado >= 50) {
    await ctxFn.flowDynamic([{
      body:
        `📊 *Llevas el 50% de tus minutos usados.*\n\n` +
        `Te quedan *${Math.floor(minutosRestantes)} minutos* este mes.`
    }]);
  }
};
 
// --------------------------------------------------
// FLOW: bienvenida
// --------------------------------------------------
const welcomeFlow = addKeyword(EVENTS.WELCOME)
  .addAction(async (ctx, ctxFn) => {
    const telefono = ctx.from;
    const input = (ctx.body || '').trim().toLowerCase();
 
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('📥 INPUT:', input);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━');
 
    if (input === 'plan_basico') {
      return enviarLinkPago(telefono, 'basico', ctxFn);
    }
 
    if (input === 'plan_pro') {
      return enviarLinkPago(telefono, 'pro', ctxFn);
    }
 
    let usuario = await Usuario.findOne({ telefono });
    const esNuevo = !usuario;
    if (!usuario) usuario = await Usuario.create({ telefono });
 
    if (esNuevo) {
      return ctxFn.flowDynamic([{
        body:
          `👋 ¡Hola! Soy el bot de *transcripción de audios de Megadev*.\n\n` +
          `🎙️ Mandame cualquier audio de voz y te devuelvo ` +
          `la *transcripción completa* + un *resumen*.\n\n` +
          `🎁 Tenés *2 audios gratuitos* para probar, ` +
          `de hasta 30 segundos cada uno.\n\n` +
          `¡Mandame tu primer audio cuando quieras! 👇`
      }]);
    }
 
    const plan = PLANES[usuario.plan];
 
    if (usuario.plan === 'free') {
      const restantes = plan.audiosMax - usuario.audiosUsados;
 
      if (restantes === 0) {
        await ctxFn.flowDynamic([{
          body: `🎙️ Solo proceso audios de voz.\n\n⛔ Ya usaste tus audios gratuitos.`
        }]);
        return enviarMenuPlanes(telefono, ctxFn,
          `💎 *Planes disponibles*\n\nElegí el que mejor se adapte a vos:`
        );
      }
 
      return ctxFn.flowDynamic([{
        body: `🎙️ Solo proceso audios de voz.\n\n🎁 Te quedan *${restantes} audio(s) gratuito(s)*`
      }]);
    }
 
    const restantes = plan.minutosMax - usuario.minutosUsados;
 
    if (usuario.fechaVencimiento && usuario.fechaVencimiento < new Date()) {
      await ctxFn.flowDynamic([{
        body: `🎙️ Solo proceso audios de voz.\n\n⚠️ Tu plan venció.`
      }]);
      return enviarMenuPlanes(telefono, ctxFn,
        `🔄 *Renovar plan*\n\nElegí el plan que querés contratar:`
      );
    }
 
    if (restantes <= 0) {
      await ctxFn.flowDynamic([{
        body: `🎙️ Solo proceso audios de voz.\n\n⛔ Usaste todos tus minutos del mes.`
      }]);
      return enviarMenuPlanes(telefono, ctxFn,
        `💎 *Planes disponibles*\n\nElegí el que mejor se adapte a vos:`
      );
    }
 
    return ctxFn.flowDynamic([{
      body: `🎙️ Solo proceso audios de voz.\n\n📊 Plan *${plan.nombre}*: te quedan *${restantes} min* este mes.`
    }]);
  });
 
// --------------------------------------------------
// FLOW: audio
// --------------------------------------------------
const audioFlow = addKeyword(EVENTS.VOICE_NOTE)
  .addAction(async (ctx, ctxFn) => {
    const telefono = ctx.from;
    let tempPath = null;
 
    try {
      let usuario = await Usuario.findOne({ telefono });
      if (!usuario) usuario = await Usuario.create({ telefono });
 
      // ✅ PASO 1: Chequeo previo sin duracion
      const chequeoInicial = usuario.puedeTranscribir(0);
 
      if (!chequeoInicial.permitido) {
        if (chequeoInicial.motivo === 'plan_vencido') {
          await ctxFn.flowDynamic([{ body: `⚠️ Tu plan venció. Renovalo para seguir transcribiendo.` }]);
          return enviarMenuPlanes(telefono, ctxFn, `🔄 *Renovar plan*\n\nElegí el plan que querés contratar:`);
        }
 
        if (usuario.plan === 'free') {
          await ctxFn.flowDynamic([{ body: `⛔ Usaste tus *2 audios gratuitos*.` }]);
          return enviarMenuPlanes(telefono, ctxFn, `💎 *Planes disponibles*\n\nElegí el que mejor se adapte a vos:`);
        }
 
        // Sin minutos en plan basico: upgrade directo a Pro
        if (usuario.plan === 'basico') {
          await ctxFn.flowDynamic([{ body: `⛔ Usaste todos tus minutos del mes.` }]);
          try {
            const { linkPago } = await crearLinkPago({ telefono, plan: 'pro' });
            return ctxFn.flowDynamic([{
              body:
                `🚀 *Upgrade a Plan Pro — $5.000/mes*\n\n` +
                `Conseguís *200 min/mes* y hasta *20 min por audio*:\n` +
                `👉 ${linkPago}`
            }]);
          } catch (err) {
            console.error('❌ Error generando link upgrade:', err.message);
            return enviarMenuPlanes(telefono, ctxFn, `💎 *Planes disponibles*\n\nElegí el que mejor se adapte a vos:`);
          }
        }
 
        // Sin minutos en plan pro: renovacion
        await ctxFn.flowDynamic([{ body: `⛔ Usaste todos tus minutos del mes.` }]);
        return enviarMenuPlanes(telefono, ctxFn, `💎 *Planes disponibles*\n\nElegí el que mejor se adapte a vos:`);
      }
 
      await ctxFn.flowDynamic([{ body: '🎙️ Procesando tu audio...' }]);
 
      const mediaId = ctx.fileData?.id;
      if (!mediaId) {
        return ctxFn.flowDynamic([{ body: '⚠️ No pude obtener el audio. Intentá de nuevo.' }]);
      }
 
      // ✅ PASO 2: Descargar
      tempPath = await downloadAudio(mediaId);
 
      // ✅ PASO 3: Duracion y validacion
      const duracionMin = await obtenerDuracionMinutos(tempPath);
      console.log(`⏱️ Duración del audio: ${duracionMin.toFixed(2)} minutos`);
 
      const chequeoDuracion = usuario.puedeTranscribir(duracionMin);
 
      if (!chequeoDuracion.permitido) {
        if (chequeoDuracion.motivo === 'audio_largo') {
          const planData = PLANES[usuario.plan];
          return ctxFn.flowDynamic([{
            body:
              `⛔ El audio dura *${Math.ceil(duracionMin)} min* y tu plan permite ` +
              `hasta *${planData.maxMinPorAudio} min* por audio.\n\n` +
              `Enviá un audio más corto o suscribite a un plan con mayor límite.`
          }]);
        }
 
        await ctxFn.flowDynamic([{ body: `⛔ No tenés minutos suficientes para este audio.` }]);
        return enviarMenuPlanes(telefono, ctxFn, `💎 *Planes disponibles*\n\nElegí el que mejor se adapte a vos:`);
      }
 
      // ✅ PASO 4: Transcribir y resumir
      const transcripcion = await transcribirAudio(tempPath);
      console.log('📝 Transcripción:', transcripcion);
 
      const resumen = await resumirTexto(transcripcion);
      console.log('📌 Resumen:', resumen);
 
      // ✅ PASO 5: Guardar en DB y descontar creditos (atomico para audios simultaneos)
      await Audio.create({ telefono, transcripcion, resumen, duracion: duracionMin });
 
      if (usuario.plan === 'free') {
        await Usuario.findOneAndUpdate(
          { telefono },
          { $inc: { audiosUsados: 1 } }
        );
        usuario.audiosUsados += 1; // actualizar local para avisos
      } else {
        await Usuario.findOneAndUpdate(
          { telefono },
          { $inc: { minutosUsados: duracionMin } }
        );
        usuario.minutosUsados += duracionMin; // actualizar local para notificarCredito
      }
 
      // ✅ PASO 6: Armar mensajes
      const MAX = 900;
      const mensajes = [];
 
      if (transcripcion.length > MAX) {
        mensajes.push({ body: `📌 *Resumen:*\n${resumen}` });
        let i = 0, parte = 1;
        const totalPartes = Math.ceil(transcripcion.length / MAX);
        while (i < transcripcion.length) {
          const fragmento = transcripcion.slice(i, i + MAX);
          mensajes.push({ body: `📝 *Transcripción (${parte}/${totalPartes}):*\n${fragmento}` });
          i += MAX;
          parte++;
        }
      } else {
        mensajes.push({ body: `📝 *Transcripción:*\n${transcripcion}\n\n📌 *Resumen:*\n${resumen}` });
      }
 
      // ✅ PASO 7: Avisos plan free
      if (usuario.plan === 'free') {
        const restantes = PLANES.free.audiosMax - usuario.audiosUsados;
 
        if (restantes === 1) {
          mensajes.push({ body: `⚠️ Te queda *1 audio gratuito*. Después necesitás un plan.` });
          return ctxFn.flowDynamic(mensajes);
        }
 
        if (restantes === 0) {
          await ctxFn.flowDynamic(mensajes);
          return enviarMenuPlanes(telefono, ctxFn,
            `🎁 Usaste tu último audio gratuito.\n\nSuscribite a un plan para seguir transcribiendo 👇`
          );
        }
      }
 
      // ✅ PASO 8: Enviar transcripcion y notificar credito si aplica
      await ctxFn.flowDynamic(mensajes);
      await notificarCredito(usuario, ctxFn);
 
    } catch (err) {
      console.error('❌ Error:', err.message);
      await ctxFn.flowDynamic([{ body: '⚠️ Hubo un error al procesar tu audio. Intentá de nuevo.' }]);
    } finally {
      if (tempPath && fs.existsSync(tempPath)) {
        fs.unlinkSync(tempPath);
        console.log('🗑️ Archivo temporal eliminado');
      }
    }
  });
 
export { welcomeFlow, audioFlow };



// import { addKeyword, EVENTS } from '@builderbot/bot';
// import axios from 'axios';
// import fs from 'fs';
// import path from 'path';
// import FormData from 'form-data';
// import ffprobe from 'ffprobe';
// import ffprobeStatic from 'ffprobe-static';
// import Audio from '../models/audio.js';
// import Usuario, { PLANES } from '../models/usuario.js';
// import { config } from '../config/index.js';
// import { crearLinkPago } from '../utils/mercadopago.js';

// const downloadAudio = async (mediaId) => {
//   const mediaResponse = await axios.get(
//     `https://graph.facebook.com/${config.version}/${mediaId}`,
//     { headers: { Authorization: `Bearer ${config.jwtToken}` } }
//   );
//   const fileUrl = mediaResponse.data.url;
//   const audioResponse = await axios.get(fileUrl, {
//     responseType: 'arraybuffer',
//     headers: { Authorization: `Bearer ${config.jwtToken}` }
//   });
//   const tempPath = path.resolve(`./temp_${mediaId}.ogg`);
//   fs.writeFileSync(tempPath, audioResponse.data);
//   return tempPath;
// };

// const obtenerDuracionMinutos = async (filePath) => {
//   try {
//     const info = await ffprobe(filePath, { path: ffprobeStatic.path });
//     const duracionSegundos = info?.streams?.[0]?.duration ?? 0;
//     return duracionSegundos / 60;
//   } catch (err) {
//     console.error('No se pudo obtener la duracion del audio:', err.message);
//     return 0;
//   }
// };

// const transcribirAudio = async (filePath) => {
//   const formData = new FormData();
//   formData.append('file', fs.createReadStream(filePath), {
//     filename: 'audio.ogg',
//     contentType: 'audio/ogg'
//   });
//   formData.append('model', 'whisper-1');
//   formData.append('language', 'es');
//   const response = await axios.post(
//     'https://api.openai.com/v1/audio/transcriptions',
//     formData,
//     { headers: { ...formData.getHeaders(), Authorization: `Bearer ${config.openai_apikey}` } }
//   );
//   return response.data.text;
// };

// const resumirTexto = async (texto) => {
//   const response = await axios.post(
//     'https://api.openai.com/v1/chat/completions',
//     {
//       model: 'gpt-4o-mini',
//       messages: [
//         {
//           role: 'system',
//           content: 'Sos un asistente que resume textos de forma clara y concisa en español rioplatense. Hace un resumen en 3 o 4 lineas destacando los puntos mas importantes. Solo devuelve el resumen, sin explicaciones ni introducciones.'
//         },
//         { role: 'user', content: texto }
//       ],
//       temperature: 0.3
//     },
//     { headers: { Authorization: `Bearer ${config.openai_apikey}`, 'Content-Type': 'application/json' } }
//   );
//   return response.data.choices[0].message.content;
// };

// const enviarMenuPlanes = (telefono, ctxFn, textoBody = null) => {
//   return ctxFn.provider.sendList(telefono, {
//     header: { type: 'text', text: 'Transcripcion de Audios' },
//     body: {
//       text: textoBody || 'Planes disponibles\n\nElegi el plan que mejor se adapte a tus necesidades:'
//     },
//     footer: { text: 'Selecciona una opcion' },
//     action: {
//       button: 'Ver planes',
//       sections: [
//         {
//           title: 'Planes de suscripcion',
//           rows: [
//             {
//               id: 'plan_basico',
//               title: 'Basico - $2.500/mes',
//               description: '60 min/mes - Max. 10 min por audio'
//             },
//             {
//               id: 'plan_pro',
//               title: 'Pro - $5.000/mes',
//               description: '200 min/mes - Max. 20 min por audio'
//             }
//           ]
//         }
//       ]
//     }
//   });
// };

// const enviarLinkPago = async (telefono, plan, ctxFn) => {
//   try {
//     const { linkPago, precio } = await crearLinkPago({ telefono, plan });
//     const nombrePlan = plan === 'basico' ? 'Basico' : 'Pro';
//     return ctxFn.flowDynamic([{
//       body:
//         'Plan ' + nombrePlan + ' - $' + precio.toLocaleString('es-AR') + '/mes\n\n' +
//         'Para activarlo, completa el pago:\n' +
//         linkPago + '\n\n' +
//         'Una vez acreditado, tu plan se activa automaticamente'
//     }]);
//   } catch (err) {
//     console.error('Error creando link de pago:', err.message);
//     return ctxFn.flowDynamic([{
//       body: 'Hubo un error al generar el link de pago. Intenta de nuevo.'
//     }]);
//   }
// };

// // --------------------------------------------------
// // NOTIFICACIONES AUTOMATICAS DE CREDITO
// // Se llama despues de cada transcripcion exitosa en planes pagos
// // --------------------------------------------------
// const notificarCredito = async (usuario, ctxFn) => {
//   if (usuario.plan === 'free') return;

//   const plan = PLANES[usuario.plan];
//   const minutosUsados = usuario.minutosUsados;
//   const minutosMax = plan.minutosMax;
//   const minutosRestantes = minutosMax - minutosUsados;
//   const porcentajeUsado = (minutosUsados / minutosMax) * 100;
//   const telefono = usuario.telefono;

//   // Sin minutos
//   if (minutosRestantes <= 0) {
//     if (usuario.plan === 'basico') {
//       try {
//         const { linkPago } = await crearLinkPago({ telefono, plan: 'pro' });
//         await ctxFn.flowDynamic([{
//           body:
//             'Usaste todos tus minutos del mes.\n\n' +
//             'Queres seguir transcribiendo? Hace un upgrade al Plan Pro y conseguis 200 min/mes:\n' +
//             linkPago + '\n\n' +
//             'O si preferis renovar el Plan Basico, selecciona la opcion del menu.'
//         }]);
//       } catch (err) {
//         console.error('Error generando link upgrade Pro:', err.message);
//       }
//     } else {
//       try {
//         const { linkPago } = await crearLinkPago({ telefono, plan: 'pro' });
//         await ctxFn.flowDynamic([{
//           body:
//             'Usaste todos tus minutos del mes.\n\n' +
//             'Renova el Plan Pro para seguir transcribiendo:\n' +
//             linkPago
//         }]);
//       } catch (err) {
//         console.error('Error generando link renovacion Pro:', err.message);
//       }
//     }
//     return;
//   }

//   // Al 80% - aviso urgente
//   if (porcentajeUsado >= 80) {
//     await ctxFn.flowDynamic([{
//       body:
//         'Estas usando el ' + Math.round(porcentajeUsado) + '% de tus minutos.\n\n' +
//         'Te quedan solo ' + Math.floor(minutosRestantes) + ' minutos este mes.\n' +
//         'Cuando se agoten, podes renovar o hacer upgrade a un plan mayor.'
//     }]);
//     return;
//   }

//   // Al 50% - aviso informativo
//   if (porcentajeUsado >= 50) {
//     await ctxFn.flowDynamic([{
//       body:
//         'Llevas el 50% de tus minutos usados.\n\n' +
//         'Te quedan ' + Math.floor(minutosRestantes) + ' minutos este mes.'
//     }]);
//   }
// };

// // --------------------------------------------------
// // FLOW: bienvenida
// // --------------------------------------------------
// const welcomeFlow = addKeyword(EVENTS.WELCOME)
//   .addAction(async (ctx, ctxFn) => {
//     const telefono = ctx.from;
//     const input = (ctx.body || '').trim().toLowerCase();

//     console.log('INPUT:', input);

//     if (input === 'plan_basico') {
//       return enviarLinkPago(telefono, 'basico', ctxFn);
//     }

//     if (input === 'plan_pro') {
//       return enviarLinkPago(telefono, 'pro', ctxFn);
//     }

//     let usuario = await Usuario.findOne({ telefono });
//     const esNuevo = !usuario;
//     if (!usuario) usuario = await Usuario.create({ telefono });

//     if (esNuevo) {
//       return ctxFn.flowDynamic([{
//         body:
//           'Hola! Soy un bot de transcripcion de audios.\n\n' +
//           'Mandame cualquier audio de voz y te devuelvo la transcripcion completa + un resumen.\n\n' +
//           'Tenes 2 audios gratuitos para probar, de hasta 30 minutos cada uno.\n\n' +
//           'Mandate tu primer audio cuando quieras!'
//       }]);
//     }

//     const plan = PLANES[usuario.plan];

//     if (usuario.plan === 'free') {
//       const restantes = plan.audiosMax - usuario.audiosUsados;

//       if (restantes === 0) {
//         await ctxFn.flowDynamic([{
//           body: 'Solo proceso audios de voz.\n\nYa usaste tus audios gratuitos.'
//         }]);
//         return enviarMenuPlanes(telefono, ctxFn, 'Planes disponibles\n\nElegi el que mejor se adapte a vos:');
//       }

//       return ctxFn.flowDynamic([{
//         body: 'Solo proceso audios de voz.\n\nTe quedan ' + restantes + ' audio(s) gratuito(s)'
//       }]);
//     }

//     const restantes = plan.minutosMax - usuario.minutosUsados;

//     if (usuario.fechaVencimiento && usuario.fechaVencimiento < new Date()) {
//       await ctxFn.flowDynamic([{
//         body: 'Solo proceso audios de voz.\n\nTu plan vencio.'
//       }]);
//       return enviarMenuPlanes(telefono, ctxFn, 'Renovar plan\n\nElegi el plan que queres contratar:');
//     }

//     if (restantes <= 0) {
//       await ctxFn.flowDynamic([{
//         body: 'Solo proceso audios de voz.\n\nUsaste todos tus minutos del mes.'
//       }]);
//       return enviarMenuPlanes(telefono, ctxFn, 'Planes disponibles\n\nElegi el que mejor se adapte a vos:');
//     }

//     return ctxFn.flowDynamic([{
//       body: 'Solo proceso audios de voz.\n\nPlan ' + plan.nombre + ': te quedan ' + restantes + ' min este mes.'
//     }]);
//   });

// // --------------------------------------------------
// // FLOW: audio
// // --------------------------------------------------
// const audioFlow = addKeyword(EVENTS.VOICE_NOTE)
//   .addAction(async (ctx, ctxFn) => {
//     const telefono = ctx.from;
//     let tempPath = null;

//     try {
//       let usuario = await Usuario.findOne({ telefono });
//       if (!usuario) usuario = await Usuario.create({ telefono });

//       // PASO 1: Chequeo previo sin duracion
//       const chequeoInicial = usuario.puedeTranscribir(0);

//       if (!chequeoInicial.permitido) {
//         if (chequeoInicial.motivo === 'plan_vencido') {
//           await ctxFn.flowDynamic([{ body: 'Tu plan vencio. Renova para seguir transcribiendo.' }]);
//           return enviarMenuPlanes(telefono, ctxFn, 'Renovar plan\n\nElegi el plan que queres contratar:');
//         }

//         if (usuario.plan === 'free') {
//           await ctxFn.flowDynamic([{ body: 'Usaste tus 2 audios gratuitos.' }]);
//           return enviarMenuPlanes(telefono, ctxFn, 'Planes disponibles\n\nElegi el que mejor se adapte a vos:');
//         }

//         // Sin minutos en plan basico: upgrade directo a Pro
//         if (usuario.plan === 'basico') {
//           await ctxFn.flowDynamic([{ body: 'Usaste todos tus minutos del mes.' }]);
//           try {
//             const { linkPago } = await crearLinkPago({ telefono, plan: 'pro' });
//             return ctxFn.flowDynamic([{
//               body:
//                 'Upgrade a Plan Pro - $5.000/mes\n\n' +
//                 'Conseguis 200 min/mes y hasta 20 min por audio:\n' +
//                 linkPago
//             }]);
//           } catch (err) {
//             console.error('Error generando link upgrade:', err.message);
//             return enviarMenuPlanes(telefono, ctxFn, 'Planes disponibles\n\nElegi el que mejor se adapte a vos:');
//           }
//         }

//         // Sin minutos en plan pro: solo renovacion
//         await ctxFn.flowDynamic([{ body: 'Usaste todos tus minutos del mes.' }]);
//         return enviarMenuPlanes(telefono, ctxFn, 'Planes disponibles\n\nElegi el que mejor se adapte a vos:');
//       }

//       await ctxFn.flowDynamic([{ body: 'Procesando tu audio...' }]);

//       const mediaId = ctx.fileData?.id;
//       if (!mediaId) {
//         return ctxFn.flowDynamic([{ body: 'No pude obtener el audio. Intenta de nuevo.' }]);
//       }

//       // PASO 2: Descargar
//       tempPath = await downloadAudio(mediaId);

//       // PASO 3: Duracion y validacion
//       const duracionMin = await obtenerDuracionMinutos(tempPath);
//       console.log('Duracion del audio: ' + duracionMin.toFixed(2) + ' minutos');

//       const chequeoDuracion = usuario.puedeTranscribir(duracionMin);

//       if (!chequeoDuracion.permitido) {
//         if (chequeoDuracion.motivo === 'audio_largo') {
//           const planData = PLANES[usuario.plan];
//           return ctxFn.flowDynamic([{
//             body:
//               'El audio dura ' + Math.ceil(duracionMin) + ' min y tu plan permite hasta ' +
//               planData.maxMinPorAudio + ' min por audio.\n\n' +
//               'Envia un audio mas corto o suscribite a un plan con mayor limite.'
//           }]);
//         }

//         await ctxFn.flowDynamic([{ body: 'No tenes minutos suficientes para este audio.' }]);
//         return enviarMenuPlanes(telefono, ctxFn, 'Planes disponibles\n\nElegi el que mejor se adapte a vos:');
//       }

//       // PASO 4: Transcribir y resumir
//       const transcripcion = await transcribirAudio(tempPath);
//       console.log('Transcripcion:', transcripcion);

//       const resumen = await resumirTexto(transcripcion);
//       console.log('Resumen:', resumen);

//       // PASO 5: Guardar en DB y descontar creditos
//       await Audio.create({ telefono, transcripcion, resumen, duracion: duracionMin });

//       if (usuario.plan === 'free') {
//         usuario.audiosUsados += 1;
//       } else {
//         usuario.minutosUsados += duracionMin;
//       }
//       await usuario.save();

//       // PASO 6: Armar mensajes
//       const MAX = 900;
//       const mensajes = [];

//       if (transcripcion.length > MAX) {
//         mensajes.push({ body: 'Resumen:\n' + resumen });
//         let i = 0, parte = 1;
//         const totalPartes = Math.ceil(transcripcion.length / MAX);
//         while (i < transcripcion.length) {
//           const fragmento = transcripcion.slice(i, i + MAX);
//           mensajes.push({ body: 'Transcripcion (' + parte + '/' + totalPartes + '):\n' + fragmento });
//           i += MAX;
//           parte++;
//         }
//       } else {
//         mensajes.push({ body: 'Transcripcion:\n' + transcripcion + '\n\nResumen:\n' + resumen });
//       }

//       // PASO 7: Avisos plan free
//       if (usuario.plan === 'free') {
//         const restantes = PLANES.free.audiosMax - usuario.audiosUsados;

//         if (restantes === 1) {
//           mensajes.push({ body: 'Te queda 1 audio gratuito. Despues necesitas un plan.' });
//           return ctxFn.flowDynamic(mensajes);
//         }

//         if (restantes === 0) {
//           await ctxFn.flowDynamic(mensajes);
//           return enviarMenuPlanes(telefono, ctxFn,
//             'Usaste tu ultimo audio gratuito.\n\nSuscribite a un plan para seguir transcribiendo'
//           );
//         }
//       }

//       // PASO 8: Enviar transcripcion y notificar credito si aplica
//       await ctxFn.flowDynamic(mensajes);
//       await notificarCredito(usuario, ctxFn);

//     } catch (err) {
//       console.error('Error:', err.message);
//       await ctxFn.flowDynamic([{ body: 'Hubo un error al procesar tu audio. Intenta de nuevo.' }]);
//     } finally {
//       if (tempPath && fs.existsSync(tempPath)) {
//         fs.unlinkSync(tempPath);
//         console.log('Archivo temporal eliminado');
//       }
//     }
//   });

// export { welcomeFlow, audioFlow };






// import { addKeyword, EVENTS } from '@builderbot/bot';
// import axios from 'axios';
// import fs from 'fs';
// import path from 'path';
// import FormData from 'form-data';
// import ffprobe from 'ffprobe';
// import ffprobeStatic from 'ffprobe-static';
// import Audio from '../models/audio.js';
// import Usuario, { PLANES } from '../models/usuario.js';
// import { config } from '../config/index.js';
// import { crearLinkPago } from '../utils/mercadopago.js';

// // --------------------------------------------------
// // DESCARGAR AUDIO DESDE META
// // --------------------------------------------------
// const downloadAudio = async (mediaId) => {
//   const mediaResponse = await axios.get(
//     `https://graph.facebook.com/${config.version}/${mediaId}`,
//     { headers: { Authorization: `Bearer ${config.jwtToken}` } }
//   );
//   const fileUrl = mediaResponse.data.url;
//   const audioResponse = await axios.get(fileUrl, {
//     responseType: 'arraybuffer',
//     headers: { Authorization: `Bearer ${config.jwtToken}` }
//   });
//   const tempPath = path.resolve(`./temp_${mediaId}.ogg`);
//   fs.writeFileSync(tempPath, audioResponse.data);
//   return tempPath;
// };

// // --------------------------------------------------
// // ✅ NUEVO: OBTENER DURACIÓN DEL AUDIO EN MINUTOS
// // Requiere instalar: npm install ffprobe ffprobe-static
// // --------------------------------------------------
// const obtenerDuracionMinutos = async (filePath) => {
//   try {
//     const info = await ffprobe(filePath, { path: ffprobeStatic.path });
//     const duracionSegundos = info?.streams?.[0]?.duration ?? 0;
//     return duracionSegundos / 60; // convertir a minutos
//   } catch (err) {
//     console.error('⚠️ No se pudo obtener la duración del audio:', err.message);
//     return 0; // si falla, devuelve 0 para no bloquear
//   }
// };

// // --------------------------------------------------
// // TRANSCRIBIR CON WHISPER
// // --------------------------------------------------
// const transcribirAudio = async (filePath) => {
//   const formData = new FormData();
//   formData.append('file', fs.createReadStream(filePath), {
//     filename: 'audio.ogg',
//     contentType: 'audio/ogg'
//   });
//   formData.append('model', 'whisper-1');
//   formData.append('language', 'es');
//   const response = await axios.post(
//     'https://api.openai.com/v1/audio/transcriptions',
//     formData,
//     { headers: { ...formData.getHeaders(), Authorization: `Bearer ${config.openai_apikey}` } }
//   );
//   return response.data.text;
// };

// // --------------------------------------------------
// // RESUMIR CON CHATGPT
// // --------------------------------------------------
// const resumirTexto = async (texto) => {
//   const response = await axios.post(
//     'https://api.openai.com/v1/chat/completions',
//     {
//       model: 'gpt-4o-mini',
//       messages: [
//         {
//           role: 'system',
//           content: `Sos un asistente que resume textos de forma clara y concisa en español rioplatense.
// Hacé un resumen en 3 o 4 líneas destacando los puntos más importantes.
// Solo devolvé el resumen, sin explicaciones ni introducciones.`
//         },
//         { role: 'user', content: texto }
//       ],
//       temperature: 0.3
//     },
//     { headers: { Authorization: `Bearer ${config.openai_apikey}`, 'Content-Type': 'application/json' } }
//   );
//   return response.data.choices[0].message.content;
// };

// // --------------------------------------------------
// // HELPER: menú desplegable de planes
// // --------------------------------------------------
// const enviarMenuPlanes = (telefono, ctxFn, textoBody = null) => {
//   return ctxFn.provider.sendList(telefono, {
//     header: { type: 'text', text: '🎙️ Transcripción de Audios' },
//     body: {
//       text: textoBody ||
//         `💎 *Planes disponibles*\n\nElegí el plan que mejor se adapte a tus necesidades:`
//     },
//     footer: { text: 'Seleccioná una opción' },
//     action: {
//       button: 'Ver planes',
//       sections: [
//         {
//           title: '💳 Planes de suscripción',
//           rows: [
//             {
//               id: 'plan_basico',
//               title: '⭐ Básico — $2.500/mes',
//               description: '60 min/mes · Máx. 10 min por audio'
//             },
//             {
//               id: 'plan_pro',
//               title: '🚀 Pro — $5.000/mes',
//               description: '200 min/mes · Máx. 20 min por audio'
//             }
//           ]
//         }
//       ]
//     }
//   });
// };

// // --------------------------------------------------
// // HELPER: generar y enviar link de pago real de MP
// // --------------------------------------------------
// const enviarLinkPago = async (telefono, plan, ctxFn) => {
//   try {
//     const { linkPago, precio } = await crearLinkPago({ telefono, plan });
//     const nombrePlan = plan === 'basico' ? 'Básico' : 'Pro';
//     return ctxFn.flowDynamic([{
//       body:
//         `✅ *Plan ${nombrePlan} — $${precio.toLocaleString('es-AR')}/mes*\n\n` +
//         `Para activarlo, completá el pago:\n` +
//         `👉 ${linkPago}\n\n` +
//         `Una vez acreditado, tu plan se activa automáticamente 🚀`
//     }]);
//   } catch (err) {
//     console.error('❌ Error creando link de pago:', err.message);
//     return ctxFn.flowDynamic([{
//       body: '⚠️ Hubo un error al generar el link de pago. Intentá de nuevo.'
//     }]);
//   }
// };

// // --------------------------------------------------
// // FLOW: bienvenida + texto genérico + selección de plan
// // --------------------------------------------------
// const welcomeFlow = addKeyword(EVENTS.WELCOME)
//   .addAction(async (ctx, ctxFn) => {
//     const telefono = ctx.from;
//     const input = (ctx.body || '').trim().toLowerCase();

//     console.log('━━━━━━━━━━━━━━━━━━━━━━━━');
//     console.log('📥 INPUT:', input);
//     console.log('━━━━━━━━━━━━━━━━━━━━━━━━');

//     if (input === 'plan_basico') {
//       return enviarLinkPago(telefono, 'basico', ctxFn);
//     }

//     if (input === 'plan_pro') {
//       return enviarLinkPago(telefono, 'pro', ctxFn);
//     }

//     let usuario = await Usuario.findOne({ telefono });
//     const esNuevo = !usuario;
//     if (!usuario) usuario = await Usuario.create({ telefono });

//     if (esNuevo) {
//       return ctxFn.flowDynamic([{
//         body:
//           `👋 ¡Hola! Soy un bot de *transcripción de audios*.\n\n` +
//           `🎙️ Mandame cualquier audio de voz y te devuelvo ` +
//           `la *transcripción completa* + un *resumen*.\n\n` +
//           `🎁 Tenés *2 audios gratuitos* para probar, ` +
//           `de hasta 30 minutos cada uno.\n\n` +
//           `¡Mandame tu primer audio cuando quieras! 👇`
//       }]);
//     }

//     const plan = PLANES[usuario.plan];

//     if (usuario.plan === 'free') {
//       const restantes = plan.audiosMax - usuario.audiosUsados;

//       if (restantes === 0) {
//         await ctxFn.flowDynamic([{
//           body: `🎙️ Solo proceso audios de voz.\n\n⛔ Ya usaste tus audios gratuitos.`
//         }]);
//         return enviarMenuPlanes(telefono, ctxFn,
//           `💎 *Planes disponibles*\n\nElegí el que mejor se adapte a vos:`
//         );
//       }

//       return ctxFn.flowDynamic([{
//         body: `🎙️ Solo proceso audios de voz.\n\n🎁 Te quedan *${restantes} audio(s) gratuito(s)*`
//       }]);
//     }

//     const restantes = plan.minutosMax - usuario.minutosUsados;

//     if (usuario.fechaVencimiento && usuario.fechaVencimiento < new Date()) {
//       await ctxFn.flowDynamic([{
//         body: `🎙️ Solo proceso audios de voz.\n\n⚠️ Tu plan venció.`
//       }]);
//       return enviarMenuPlanes(telefono, ctxFn,
//         `🔄 *Renovar plan*\n\nElegí el plan que querés contratar:`
//       );
//     }

//     if (restantes <= 0) {
//       await ctxFn.flowDynamic([{
//         body: `🎙️ Solo proceso audios de voz.\n\n⛔ Usaste todos tus minutos del mes.`
//       }]);
//       return enviarMenuPlanes(telefono, ctxFn,
//         `💎 *Planes disponibles*\n\nElegí el que mejor se adapte a vos:`
//       );
//     }

//     return ctxFn.flowDynamic([{
//       body: `🎙️ Solo proceso audios de voz.\n\n📊 Plan *${plan.nombre}*: te quedan *${restantes} min* este mes.`
//     }]);
//   });

// // --------------------------------------------------
// // FLOW: audio
// // --------------------------------------------------
// const audioFlow = addKeyword(EVENTS.VOICE_NOTE)
//   .addAction(async (ctx, ctxFn) => {
//     const telefono = ctx.from;
//     let tempPath = null;

//     try {
//       let usuario = await Usuario.findOne({ telefono });
//       if (!usuario) usuario = await Usuario.create({ telefono });

//       // ✅ PASO 1: Chequeo previo sin duración (vencimiento y créditos en general)
//       const chequeoInicial = usuario.puedeTranscribir(0);

//       if (!chequeoInicial.permitido) {
//         if (chequeoInicial.motivo === 'plan_vencido') {
//           await ctxFn.flowDynamic([{ body: `⚠️ Tu plan venció. Renovalo para seguir transcribiendo.` }]);
//           return enviarMenuPlanes(telefono, ctxFn, `🔄 *Renovar plan*\n\nElegí el plan que querés contratar:`);
//         }

//         const introMsg = usuario.plan === 'free'
//           ? `⛔ Usaste tus *2 audios gratuitos*.`
//           : `⛔ Usaste todos tus minutos del mes.`;

//         await ctxFn.flowDynamic([{ body: introMsg }]);
//         return enviarMenuPlanes(telefono, ctxFn, `💎 *Planes disponibles*\n\nElegí el que mejor se adapte a vos:`);
//       }

//       await ctxFn.flowDynamic([{ body: '🎙️ Procesando tu audio...' }]);

//       const mediaId = ctx.fileData?.id;
//       if (!mediaId) {
//         return ctxFn.flowDynamic([{ body: '⚠️ No pude obtener el audio. Intentá de nuevo.' }]);
//       }

//       // ✅ PASO 2: Descargar el audio
//       tempPath = await downloadAudio(mediaId);

//       // ✅ PASO 3: Obtener duración real y validar contra el plan
//       const duracionMin = await obtenerDuracionMinutos(tempPath);
//       console.log(`⏱️ Duración del audio: ${duracionMin.toFixed(2)} minutos`);

//       const chequeoDuracion = usuario.puedeTranscribir(duracionMin);

//       if (!chequeoDuracion.permitido) {
//         if (chequeoDuracion.motivo === 'audio_largo') {
//           const plan = PLANES[usuario.plan];
//           return ctxFn.flowDynamic([{
//             body:
//               `⛔ El audio dura *${Math.ceil(duracionMin)} min* y tu plan permite ` +
//               `hasta *${plan.maxMinPorAudio} min* por audio.\n\n` +
//               `Enviá un audio más corto o suscribite a un plan con mayor límite.`
//           }]);
//         }

//         // Sin minutos suficientes (planes pagos)
//         await ctxFn.flowDynamic([{ body: `⛔ No tenés minutos suficientes para este audio.` }]);
//         return enviarMenuPlanes(telefono, ctxFn, `💎 *Planes disponibles*\n\nElegí el que mejor se adapte a vos:`);
//       }

//       // ✅ PASO 4: Transcribir y resumir
//       const transcripcion = await transcribirAudio(tempPath);
//       console.log('📝 Transcripción:', transcripcion);

//       const resumen = await resumirTexto(transcripcion);
//       console.log('📌 Resumen:', resumen);

//       // ✅ PASO 5: Guardar en DB y descontar créditos
//       await Audio.create({ telefono, transcripcion, resumen, duracion: duracionMin });

//       if (usuario.plan === 'free') {
//         usuario.audiosUsados += 1;
//       } else {
//         // ✅ Descontar minutos reales en planes pagos
//         usuario.minutosUsados += duracionMin;
//       }
//       await usuario.save();

//       // ✅ PASO 6: Armar mensajes de respuesta
//       const MAX = 900;
//       const mensajes = [];

//       if (transcripcion.length > MAX) {
//         mensajes.push({ body: `📌 *Resumen:*\n${resumen}` });
//         let i = 0, parte = 1;
//         const totalPartes = Math.ceil(transcripcion.length / MAX);
//         while (i < transcripcion.length) {
//           const fragmento = transcripcion.slice(i, i + MAX);
//           mensajes.push({ body: `📝 *Transcripción (${parte}/${totalPartes}):*\n${fragmento}` });
//           i += MAX;
//           parte++;
//         }
//       } else {
//         mensajes.push({ body: `📝 *Transcripción:*\n${transcripcion}\n\n📌 *Resumen:*\n${resumen}` });
//       }

//       if (usuario.plan === 'free') {
//         const restantes = PLANES.free.audiosMax - usuario.audiosUsados;

//         if (restantes === 1) {
//           mensajes.push({ body: `⚠️ Te queda *1 audio gratuito*. Después necesitás un plan.` });
//           return ctxFn.flowDynamic(mensajes);
//         }

//         if (restantes === 0) {
//           await ctxFn.flowDynamic(mensajes);
//           return enviarMenuPlanes(telefono, ctxFn,
//             `🎁 Usaste tu último audio gratuito.\n\nSuscribite a un plan para seguir transcribiendo 👇`
//           );
//         }
//       }

//       return ctxFn.flowDynamic(mensajes);

//     } catch (err) {
//       console.error('❌ Error:', err.message);
//       await ctxFn.flowDynamic([{ body: '⚠️ Hubo un error al procesar tu audio. Intentá de nuevo.' }]);
//     } finally {
//       if (tempPath && fs.existsSync(tempPath)) {
//         fs.unlinkSync(tempPath);
//         console.log('🗑️ Archivo temporal eliminado');
//       }
//     }
//   });

// export { welcomeFlow, audioFlow };

