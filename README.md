# Chat efímero

Chat en tiempo real (página estática, sin build) sobre Supabase. Fotos de **una sola vista**: cuando el otro la abre se borra de la base y del chat de los dos.

## Puesta en marcha
1. En el SQL Editor del proyecto de Supabase correr `supabase.sql` (una vez).
2. Poner URL y llave pública (anon/publishable) en `config.js`.
3. Subir la carpeta tal cual a Vercel/Netlify/GitHub Pages (necesita https para `crypto.subtle`).

## Cómo funciona
- Sala = código que se inventan los dos (mín. 6). Solo viaja su hash SHA-256.
- Tablas con RLS y sin políticas: todo pasa por funciones `chat_*` (`security definer`).
- Tiempo real por Realtime Broadcast; por el canal nunca pasa una imagen.
- `chat_ver_foto` hace `delete … returning`: entrega la foto una vez y la borra junto con su mensaje. Quien la envió no puede abrirla.
- El visor dibuja en un `<canvas>` (sin "guardar imagen"), se cierra a los 15 s o al salir de la pestaña.
- Fotos sin abrir se borran solas a los 7 días.

Límite real: nadie impide una captura de pantalla o una foto a la pantalla.
