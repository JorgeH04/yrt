// utils/sendEmail.js
import { Resend } from 'resend';

const resend = new Resend(process.env.RESEND_API_KEY);

export const sendPedidoEmail = async (order) => {
  try {
    // Construir lista de productos en HTML
    const itemsHtml = order.pedido.items
      .map(it => `<li>${it.cantidad} x ${it.nombre} — $${it.subtotal.toLocaleString()}</li>`)
      .join('');

    await resend.emails.send({
      from: 'Pizzería Tío Juan <onboarding@resend.dev>',  
      to: 'jhessle04@gmail.com', // destinatario del pedido
      subject: `Nuevo pedido confirmado - ${order.nombre}`,
      html: `
        <h2>Nuevo pedido desde WhatsApp</h2>
        <p><strong>Cliente:</strong> ${order.nombre}</p>
        <p><strong>Teléfono:</strong> <a href="https://wa.me/${order.telefono}">+${order.telefono}</a></p>
        <p><strong>Productos:</strong></p>
        <ul>${itemsHtml}</ul>
        <p><strong>Total:</strong> $${order.pedido.total.toLocaleString()}</p>
        <p><em>${new Date().toLocaleString('es-AR')}</em></p>
        <br>
        <a href="https://wa.me/${order.telefono}?text=Hola%20${encodeURIComponent(order.nombre.split(' ')[0])}%20gracias%20por%20realizar%20tu%20pedido"
           style="background:#25d366;color:white;padding:10px 20px;text-decoration:none;border-radius:5px;">
           Contactar por WhatsApp
        </a>
      `
    });

    console.log('Email de pedido enviado:', order.nombre);
  } catch (error) {
    console.error('Error enviando email de pedido:', error.message);
  }
};
