
// import 'dotenv/config';
// import express from 'express';
// import axios from 'axios';
// import mongoose from 'mongoose';
// import Usuario from './models/usuario.js';
 
// const app = express();
// app.use(express.json());
 
// const PORT_WEBHOOK = process.env.PORT_WEBHOOK || 3009;
 
// // --------------------------------------------------
// // CONEXIÓN A MONGODB
// // --------------------------------------------------
// const connectDB = async () => {
//   try {
//     const uri = process.env.MONGO_URI;
//     if (!uri) throw new Error('No se encontró MONGO_URI en el .env');
//     await mongoose.connect(uri);
//     console.log('✅ Webhook server conectado a MongoDB');
//   } catch (error) {
//     console.error('❌ Error al conectar a MongoDB:', error.message);
//   }
// };
 
// // --------------------------------------------------
// // ✅ VENCIMIENTO DE PRUEBA: 20 minutos
// // Cuando termines las pruebas, cambiá a 30 días:
// //   fecha.setDate(fecha.getDate() + 30);
// // --------------------------------------------------
// const calcularVencimiento = () => {
//   const fecha = new Date();
//   fecha.setMinutes(fecha.getMinutes() + 20); // ✅ PRUEBA: 20 minutos
//   return fecha;
// };
 
// const PLANES_VALIDOS = ['basico', 'pro'];
 
// // --------------------------------------------------
// // POST /webhook/mp
// // --------------------------------------------------
// app.post('/webhook/mp', async (req, res) => {
//   try {
//     const { type, data } = req.body;
//     console.log('📩 Webhook MP recibido:', JSON.stringify(req.body, null, 2));
 
//     if (type !== 'payment') return res.sendStatus(200);
 
//     const paymentId = data?.id;
//     if (!paymentId) return res.sendStatus(200);
 
//     const mpResponse = await axios.get(
//       `https://api.mercadopago.com/v1/payments/${paymentId}`,
//       { headers: { Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}` } }
//     );
 
//     const payment = mpResponse.data;
//     console.log('💳 Pago:', payment.status, '| ref:', payment.external_reference);
 
//     if (payment.status !== 'approved') return res.sendStatus(200);
 
//     const [plan, telefono] = (payment.external_reference || '').split('__');
 
//     if (!PLANES_VALIDOS.includes(plan) || !telefono) {
//       console.warn('⚠️ external_reference inválido:', payment.external_reference);
//       return res.sendStatus(200);
//     }
 
//     const vencimiento = calcularVencimiento();
 
//     await Usuario.findOneAndUpdate(
//       { telefono },
//       {
//         plan,
//         minutosUsados: 0,
//         fechaVencimiento: vencimiento
//       },
//       { upsert: true }
//     );
 
//     console.log(`✅ Plan "${plan}" activado para ${telefono} — vence: ${vencimiento.toLocaleString('es-AR')}`);
//     return res.sendStatus(200);
 
//   } catch (err) {
//     console.error('❌ Error en webhook MP:', err.message);
//     return res.sendStatus(500);
//   }
// });
 
// // --------------------------------------------------
// // Páginas de redirección
// // --------------------------------------------------
// app.get('/pago/exito', (req, res) => {
//   res.send(`
//     <html><body style="font-family:sans-serif;text-align:center;padding:40px">
//       <h1>✅ ¡Pago exitoso!</h1>
//       <p>Tu plan fue activado. Volvé a WhatsApp y seguí transcribiendo 🎙️</p>
//     </body></html>
//   `);
// });
 
// app.get('/pago/fallo', (req, res) => {
//   res.send(`
//     <html><body style="font-family:sans-serif;text-align:center;padding:40px">
//       <h1>❌ El pago falló</h1>
//       <p>Podés intentarlo de nuevo desde WhatsApp.</p>
//     </body></html>
//   `);
// });
 
// app.get('/pago/pendiente', (req, res) => {
//   res.send(`
//     <html><body style="font-family:sans-serif;text-align:center;padding:40px">
//       <h1>⏳ Pago pendiente</h1>
//       <p>Cuando se acredite, tu plan se activa automáticamente.</p>
//     </body></html>
//   `);
// });
 
// // --------------------------------------------------
// // ARRANCAR
// // --------------------------------------------------
// connectDB().then(() => {
//   app.listen(PORT_WEBHOOK, () => {
//     console.log(`🔔 Webhook server corriendo en el puerto ${PORT_WEBHOOK}`);
//   });
// });

// import 'dotenv/config';
// import express from 'express';
// import axios from 'axios';
// import mongoose from 'mongoose';
// import Usuario from './models/usuario.js';

// const app = express();
// app.use(express.json());

// // --------------------------------------------------
// // ✅ USAR EL MISMO PUERTO QUE NGROK TUNEA (3008)
// // Antes estaba en 3009 → el webhook de MP nunca llegaba
// // --------------------------------------------------
// const PORT_WEBHOOK = process.env.PORT_WEBHOOK || 3008;

// // --------------------------------------------------
// // CONEXIÓN A MONGODB
// // --------------------------------------------------
// const connectDB = async () => {
//   try {
//     const uri = process.env.MONGO_URI;
//     if (!uri) throw new Error('No se encontró MONGO_URI en el .env');
//     await mongoose.connect(uri);
//     console.log('✅ Webhook server conectado a MongoDB');
//   } catch (error) {
//     console.error('❌ Error al conectar a MongoDB:', error.message);
//   }
// };

// // --------------------------------------------------
// // VENCIMIENTO: 20 minutos para pruebas
// // Para producción: fecha.setDate(fecha.getDate() + 30)
// // --------------------------------------------------
// const calcularVencimiento = () => {
//   const fecha = new Date();
//   fecha.setMinutes(fecha.getMinutes() + 20); // ✅ PRUEBA
//   return fecha;
// };

// const PLANES_VALIDOS = ['basico', 'pro'];

// // --------------------------------------------------
// // POST /webhook/mp — MercadoPago notifica acá
// // --------------------------------------------------
// app.post('/webhook/mp', async (req, res) => {
//   try {
//     const { type, data } = req.body;
//     console.log('📩 Webhook MP recibido:', JSON.stringify(req.body, null, 2));

//     if (type !== 'payment') return res.sendStatus(200);

//     const paymentId = data?.id;
//     if (!paymentId) return res.sendStatus(200);

//     const mpResponse = await axios.get(
//       `https://api.mercadopago.com/v1/payments/${paymentId}`,
//       { headers: { Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}` } }
//     );

//     const payment = mpResponse.data;
//     console.log('💳 Pago:', payment.status, '| ref:', payment.external_reference);

//     if (payment.status !== 'approved') return res.sendStatus(200);

//     const [plan, telefono] = (payment.external_reference || '').split('__');

//     if (!PLANES_VALIDOS.includes(plan) || !telefono) {
//       console.warn('⚠️ external_reference inválido:', payment.external_reference);
//       return res.sendStatus(200);
//     }

//     const vencimiento = calcularVencimiento();

//     await Usuario.findOneAndUpdate(
//       { telefono },
//       {
//         plan,
//         minutosUsados: 0,
//         fechaVencimiento: vencimiento
//       },
//       { upsert: true }
//     );

//     console.log(`✅ Plan "${plan}" activado para ${telefono} — vence: ${vencimiento.toLocaleString('es-AR')}`);
//     return res.sendStatus(200);

//   } catch (err) {
//     console.error('❌ Error en webhook MP:', err.message);
//     return res.sendStatus(500);
//   }
// });

// // --------------------------------------------------
// // ✅ REDIRECCIÓN A WHATSAPP luego del pago
// // El número de WA se lee desde el .env: WA_NUMBER
// // Ejemplo en .env: WA_NUMBER=5491112345678
// // --------------------------------------------------
// app.get('/pago/exito', (req, res) => {
//   const waNumber = process.env.WA_NUMBER;
//   const mensaje = encodeURIComponent('✅ ¡Hola! Acabo de realizar el pago. ¿Mi plan ya está activo?');
//   const waUrl = `https://wa.me/${waNumber}?text=${mensaje}`;

//   res.send(`
//     <html>
//       <head>
//         <meta charset="UTF-8">
//         <meta name="viewport" content="width=device-width, initial-scale=1.0">
//         <title>¡Pago exitoso!</title>
//         <style>
//           body {
//             font-family: sans-serif;
//             text-align: center;
//             padding: 40px 20px;
//             background: #f0fdf4;
//             color: #166534;
//           }
//           h1 { font-size: 2rem; margin-bottom: 10px; }
//           p { font-size: 1rem; color: #555; margin-bottom: 30px; }
//           a.btn {
//             display: inline-block;
//             background: #25D366;
//             color: white;
//             text-decoration: none;
//             padding: 14px 28px;
//             border-radius: 8px;
//             font-size: 1.1rem;
//             font-weight: bold;
//           }
//           a.btn:hover { background: #1ebe5d; }
//         </style>
//         <script>
//           // Redirigir automáticamente a WhatsApp a los 3 segundos
//           setTimeout(() => { window.location.href = "${waUrl}"; }, 3000);
//         </script>
//       </head>
//       <body>
//         <h1>✅ ¡Pago exitoso!</h1>
//         <p>Tu plan fue activado. Serás redirigido a WhatsApp en unos segundos...</p>
//         <a class="btn" href="${waUrl}">🟢 Ir a WhatsApp ahora</a>
//       </body>
//     </html>
//   `);
// });

// app.get('/pago/fallo', (req, res) => {
//   const waNumber = process.env.WA_NUMBER;
//   const mensaje = encodeURIComponent('❌ Tuve un problema con el pago. ¿Me podés ayudar?');
//   const waUrl = `https://wa.me/${waNumber}?text=${mensaje}`;

//   res.send(`
//     <html>
//       <head>
//         <meta charset="UTF-8">
//         <meta name="viewport" content="width=device-width, initial-scale=1.0">
//         <title>Pago fallido</title>
//         <style>
//           body {
//             font-family: sans-serif;
//             text-align: center;
//             padding: 40px 20px;
//             background: #fef2f2;
//             color: #991b1b;
//           }
//           h1 { font-size: 2rem; margin-bottom: 10px; }
//           p { font-size: 1rem; color: #555; margin-bottom: 30px; }
//           a.btn {
//             display: inline-block;
//             background: #25D366;
//             color: white;
//             text-decoration: none;
//             padding: 14px 28px;
//             border-radius: 8px;
//             font-size: 1.1rem;
//             font-weight: bold;
//           }
//         </style>
//         <script>
//           setTimeout(() => { window.location.href = "${waUrl}"; }, 3000);
//         </script>
//       </head>
//       <body>
//         <h1>❌ El pago falló</h1>
//         <p>Podés intentarlo de nuevo. Serás redirigido a WhatsApp...</p>
//         <a class="btn" href="${waUrl}">🟢 Volver a WhatsApp</a>
//       </body>
//     </html>
//   `);
// });

// app.get('/pago/pendiente', (req, res) => {
//   const waNumber = process.env.WA_NUMBER;
//   const mensaje = encodeURIComponent('⏳ Mi pago quedó pendiente. ¿Cuándo se activa el plan?');
//   const waUrl = `https://wa.me/${waNumber}?text=${mensaje}`;

//   res.send(`
//     <html>
//       <head>
//         <meta charset="UTF-8">
//         <meta name="viewport" content="width=device-width, initial-scale=1.0">
//         <title>Pago pendiente</title>
//         <style>
//           body {
//             font-family: sans-serif;
//             text-align: center;
//             padding: 40px 20px;
//             background: #fffbeb;
//             color: #92400e;
//           }
//           h1 { font-size: 2rem; margin-bottom: 10px; }
//           p { font-size: 1rem; color: #555; margin-bottom: 30px; }
//           a.btn {
//             display: inline-block;
//             background: #25D366;
//             color: white;
//             text-decoration: none;
//             padding: 14px 28px;
//             border-radius: 8px;
//             font-size: 1.1rem;
//             font-weight: bold;
//           }
//         </style>
//         <script>
//           setTimeout(() => { window.location.href = "${waUrl}"; }, 3000);
//         </script>
//       </head>
//       <body>
//         <h1>⏳ Pago pendiente</h1>
//         <p>Cuando se acredite, tu plan se activa automáticamente. Redirigiendo a WhatsApp...</p>
//         <a class="btn" href="${waUrl}">🟢 Ir a WhatsApp</a>
//       </body>
//     </html>
//   `);
// });

// // --------------------------------------------------
// // ARRANCAR
// // --------------------------------------------------
// connectDB().then(() => {
//   app.listen(PORT_WEBHOOK, () => {
//     console.log(`🔔 Webhook server corriendo en el puerto ${PORT_WEBHOOK}`);
//   });
// });