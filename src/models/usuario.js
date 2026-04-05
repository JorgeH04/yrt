// import mongoose from 'mongoose';

// const UsuarioSchema = new mongoose.Schema({
//   telefono:         { type: String, required: true, unique: true, index: true },
//   plan:             { type: String, enum: ['free', 'basico', 'pro', 'business'], default: 'free' },
//   audiosUsados:     { type: Number, default: 0 },   // contador para plan free
//   minutosUsados:    { type: Number, default: 0 },   // acumulado mensual para planes pagos
//   fechaVencimiento: { type: Date, default: null },   // cuándo vence el plan pago
//   activo:           { type: Boolean, default: true },
//   creadoEn:         { type: Date, default: Date.now }
// });

// export default mongoose.model('Usuario', UsuarioSchema);


// import mongoose from 'mongoose';

// // --------------------------------------------------
// // CONFIGURACIÓN DE PLANES
// // --------------------------------------------------
// export const PLANES = {
//   free: {
//     nombre: 'Gratuito',
//     audiosMax: 2,          // cantidad máxima de audios
//     minutosMax: null,       // no aplica
//     maxMinPorAudio: 0.5,     // máx 30 min por audio
//     precio: 0,
//   },
//   basico: {
//     nombre: 'Básico',
//     audiosMax: null,        // no aplica
//     minutosMax: 60,         // 60 min/mes
//     maxMinPorAudio: 10,     // máx 10 min por audio
//     precio: 2500,
//   },
//   pro: {
//     nombre: 'Pro',
//     audiosMax: null,
//     minutosMax: 200,        // 200 min/mes
//     maxMinPorAudio: 20,     // máx 20 min por audio
//     precio: 5000,
//   },
// };

// const UsuarioSchema = new mongoose.Schema({
//   telefono:         { type: String, required: true, unique: true, index: true },
//   plan:             { type: String, enum: ['free', 'basico', 'pro'], default: 'free' },
//   audiosUsados:     { type: Number, default: 0 },   // para plan free
//   minutosUsados:    { type: Number, default: 0 },   // acumulado mensual planes pagos
//   fechaVencimiento: { type: Date, default: null },   // vencimiento plan pago
//   activo:           { type: Boolean, default: true },
//   creadoEn:         { type: Date, default: Date.now }
// });

// // --------------------------------------------------
// // MÉTODO: chequear si puede procesar un audio
// // Devuelve { permitido: bool, motivo: string|null }
// // duracionMin = duración del audio en minutos (puede ser null si no se sabe aún)
// // --------------------------------------------------
// UsuarioSchema.methods.puedeTranscribir = function (duracionMin = 0) {
//   const plan = PLANES[this.plan];

//   // Plan free: máximo N audios
//   if (this.plan === 'free') {
//     if (this.audiosUsados >= plan.audiosMax) {
//       return { permitido: false, motivo: 'sin_credito' };
//     }
//     if (duracionMin > plan.maxMinPorAudio) {
//       return { permitido: false, motivo: 'audio_largo' };
//     }
//     return { permitido: true, motivo: null };
//   }

//   // Planes pagos: chequear vencimiento
//   if (this.fechaVencimiento && this.fechaVencimiento < new Date()) {
//     return { permitido: false, motivo: 'plan_vencido' };
//   }

//   // Chequear duración máxima por audio
//   if (duracionMin > plan.maxMinPorAudio) {
//     return { permitido: false, motivo: 'audio_largo' };
//   }

//   // Chequear minutos acumulados
//   if (this.minutosUsados + duracionMin > plan.minutosMax) {
//     return { permitido: false, motivo: 'sin_credito' };
//   }

//   return { permitido: true, motivo: null };
// };

// export default mongoose.model('Usuario', UsuarioSchema);   


import mongoose from 'mongoose';

// --------------------------------------------------
// CONFIGURACIÓN DE PLANES
// --------------------------------------------------
export const PLANES = {
  free: {
    nombre: 'Gratuito',
    audiosMax: 2,          // cantidad máxima de audios
    minutosMax: null,       // no aplica
    maxMinPorAudio: 0.5,   // máx 30 min por audio
    precio: 0,
  },
  basico: {
    nombre: 'Básico',
    audiosMax: null,        // no aplica
    minutosMax: 60,         // 60 min/mes
    maxMinPorAudio: 10,     // máx 10 min por audio
    precio: 2500,
  },
  pro: {
    nombre: 'Pro',
    audiosMax: null,
    minutosMax: 200,        // 200 min/mes
    maxMinPorAudio: 20,     // máx 20 min por audio
    precio: 5000,
  },
};

const UsuarioSchema = new mongoose.Schema({
  telefono:         { type: String, required: true, unique: true, index: true },
  plan:             { type: String, enum: ['free', 'basico', 'pro'], default: 'free' },
  audiosUsados:     { type: Number, default: 0 },   // para plan free
  minutosUsados:    { type: Number, default: 0 },   // acumulado mensual planes pagos
  fechaVencimiento: { type: Date, default: null },   // vencimiento plan pago
  activo:           { type: Boolean, default: true },
  creadoEn:         { type: Date, default: Date.now }
});

// --------------------------------------------------
// MÉTODO: chequear si puede procesar un audio
// Devuelve { permitido: bool, motivo: string|null }
// duracionMin = duración del audio en minutos (puede ser null si no se sabe aún)
// --------------------------------------------------
UsuarioSchema.methods.puedeTranscribir = function (duracionMin = 0) {
  // --------------------------------------------------
  // NÚMEROS VIP — acceso ilimitado sin restricciones
  // Configurar en .env: NUMEROS_VIP=5491169544840,5491112345678
  // --------------------------------------------------
  const vip = (process.env.NUMEROS_VIP || '').split(',').map(n => n.trim()).filter(Boolean);
  if (vip.includes(this.telefono)) {
    return { permitido: true, motivo: null };
  }

  const plan = PLANES[this.plan];

  // Plan free: máximo N audios
  if (this.plan === 'free') {
    if (this.audiosUsados >= plan.audiosMax) {
      return { permitido: false, motivo: 'sin_credito' };
    }
    if (duracionMin > plan.maxMinPorAudio) {
      return { permitido: false, motivo: 'audio_largo' };
    }
    return { permitido: true, motivo: null };
  }

  // Planes pagos: chequear vencimiento
  if (this.fechaVencimiento && this.fechaVencimiento < new Date()) {
    return { permitido: false, motivo: 'plan_vencido' };
  }

  // Chequear duración máxima por audio
  if (duracionMin > plan.maxMinPorAudio) {
    return { permitido: false, motivo: 'audio_largo' };
  }

  // Chequear minutos acumulados
  if (this.minutosUsados + duracionMin > plan.minutosMax) {
    return { permitido: false, motivo: 'sin_credito' };
  }

  return { permitido: true, motivo: null };
};

export default mongoose.model('Usuario', UsuarioSchema);