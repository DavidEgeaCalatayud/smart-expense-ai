# Enable Banking para cuentas personales

En **Mi dinero → Mis bancos** puedes consultar el saldo en euros de cada cuenta autorizada. Elige un banco del catálogo de Enable Banking y completa la autorización en el navegador. Smart Expense AI no pide la contraseña del banco. Esta función está desactivada de fábrica y se limita a un usuario de la instalación.

## Probar en local con datos ficticios

1. Arranca la aplicación con `docker compose up -d --build` y entra en [Smart Expense AI](http://localhost:5173). Con la sesión iniciada, abre [tu perfil en la API](http://localhost:5173/api/v1/auth/me) en el mismo navegador. El campo `id` es el UUID del titular.
2. En el [panel de Enable Banking](https://enablebanking.com/sign-in/) registra una aplicación **Sandbox** para información de cuentas (AIS). Registra exactamente `http://localhost:5173/api/v2/banking/callback` como URL de retorno para esta prueba local. Guarda el PEM fuera del repositorio y de las carpetas que se copian al construir las imágenes. El proceso de la API debe poder leerlo.
3. En el archivo local `.env` de la raíz, configura las cuatro variables de la tabla. Para generar una clave de cifrado independiente ejecuta en el entorno Python del backend `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`. Guarda la salida de forma privada y estable. Si ya hay conexiones, cambiar la clave impide descifrarlas.
4. Ejecuta `docker compose -f compose.yaml -f compose.banking.yaml up -d --build`. Esta configuración fuerza el entorno de pruebas. El backend aplica la migración `0018_personal_banking` al arrancar.
5. En **Mi dinero → Mis bancos → Conectar banco** selecciona España y una entidad de pruebas disponible. Consulta las [instrucciones del sandbox](https://enablebanking.com/docs/api/sandbox/) para esa entidad. También puedes configurar Mock ASPSP con datos ficticios en el panel. Comprueba que ves el aviso de pruebas.
6. Autoriza, vuelve a **Mi dinero** y pulsa **Consultar saldo**. Repite con otra cuenta, comprueba la fecha de consulta y desconecta el banco. El patrimonio manual debe permanecer igual.

| Variable del servidor | Valor |
| --- | --- |
| `ENABLE_BANKING_OWNER_ID` | UUID de la cuenta autenticada de Smart Expense AI |
| `ENABLE_BANKING_APPLICATION_ID` | UUID de la aplicación de Enable Banking |
| `ENABLE_BANKING_PRIVATE_KEY_PATH` | Ruta absoluta al PEM de esa aplicación. En Compose se monta como secreto de solo lectura |
| `ENABLE_BANKING_ENCRYPTION_KEY` | Clave Fernet exclusiva de esta instalación, distinta de la usada para firmar las sesiones de la app |

Si arrancas FastAPI y Vite por separado, configura también `APP_DEBUG=false`, `ENABLE_BANKING_MODE=sandbox` y `ENABLE_BANKING_REDIRECT_URL=http://localhost:8000/api/v2/banking/callback`. Registra esa URL exacta en el panel, usa `FRONTEND_ORIGIN=http://localhost:5173`, ejecuta `alembic upgrade head` en el backend e inicia Uvicorn con `--no-access-log`. El overlay está pensado para un navegador en el ordenador. Desde un teléfono, localhost apunta al propio móvil.

## Usar tus cuentas reales en una instalación privada

- Usa un servidor propio con HTTPS, PostgreSQL, copias protegidas y control de acceso. Evita usar una demo pública o una base de datos de pruebas para tus cuentas. Comprueba que el proxy, el alojamiento y la monitorización omiten los parámetros de consulta del retorno y los cuerpos de las solicitudes. El código de autorización y el estado son sensibles.
- Registra una **nueva** aplicación de producción de tipo AIS. En el panel elige **Activate by linking accounts** y vincula tus cuentas personales. En modo restringido solo se pueden consultar las cuentas vinculadas. Para la aplicación hace falta autorizar el acceso de nuevo. Consulta las [instrucciones de activación](https://enablebanking.com/docs/api/linked-accounts/) y las [condiciones de uso](https://enablebanking.com/terms/).
- Configura exclusivamente en el servidor las cuatro variables anteriores con valores para producción y establece `ENABLE_BANKING_MODE=production`. Registra y configura en `ENABLE_BANKING_REDIRECT_URL` la dirección HTTPS de la API terminada en `/api/v2/banking/callback`. Usa `APP_ENV=production`, `AUTH_COOKIE_SECURE=true`, `APP_DEBUG=false`, el origen web HTTPS sin barra final en `FRONTEND_ORIGIN` y los dominios de la instalación en `ALLOWED_HOSTS`.
- El móvil requiere una compilación con `EXPO_PUBLIC_API_BASE_URL` apuntando a esa API por HTTPS. El navegador del teléfono debe poder abrir la URL de retorno. Vuelve a la app al terminar. Si la lista no se ha actualizado, pulsa **Recargar bancos**. El PEM y la clave de cifrado nunca deben ir a variables públicas de Expo o Vite, al repositorio ni al chat.
- Selecciona de una vez las cuentas que quieras consultar en cada entidad. Hay una conexión por banco, país, aplicación y titular. Para cambiar las cuentas o renovar un permiso caducado, desconecta y vuelve a vincular la entidad. La lista se obtiene del proveedor y puede diferir entre pruebas y producción.

## Datos y límites de esta versión

El servidor firma cada petición con RS256. Pide permiso para saldos personales durante un máximo de 90 días, ajustado al límite del banco. El estado aleatorio de cada intento caduca en 10 minutos. Se guarda un resumen del estado, que se consume una única vez incluso si el usuario cancela. Los intentos vencidos se limpian al iniciar otra autorización. La [referencia de la API](https://enablebanking.com/docs/api/reference/) describe el flujo y los tipos de saldo.

Se guardan el titular interno, la entidad, el país, el identificador de aplicación y la caducidad. La sesión del proveedor, los identificadores de cuenta, las terminaciones de IBAN y la última lectura con fecha se guardan cifrados. No se conserva el IBAN completo. La app solo recibe identificadores locales y datos de presentación. La exportación de privacidad incluye las lecturas de la aplicación activa, sin credenciales. Estos saldos no entran en la sincronización offline ni en el asistente financiero.

- **Consultar saldo** solicita una lectura al banco por cuenta. **Recargar bancos** vuelve a leer los datos guardados en el servidor. No hay consultas bancarias en segundo plano.
- Se muestra un único saldo en EUR, con preferencia por el disponible intradía (ITAV), disponible al cierre (CLAV), contable intradía (ITBD) y contable al cierre (CLBD), en ese orden. La fecha indica cuándo se consultó. Si el banco falla, la lectura anterior mantiene su fecha. Un saldo ausente nunca se sustituye por cero.
- Las cuentas sin identificador utilizable o en otra moneda se omiten. No se solicitan movimientos ni pagos. Los saldos se muestran aparte para evitar duplicados con las cuentas manuales.
- **Desconectar banco** pide al proveedor cerrar la sesión y elimina la conexión local tras recibir confirmación. Si falla, vuelve a intentarlo y revisa los permisos en tu banco. Al borrar el usuario se intenta cerrar las sesiones y se eliminan por cascada los datos locales incluso si el proveedor no responde. Antes de cambiar de claves, desactivar la integración o revertir la migración, desconecta las entidades y revisa los permisos en tu banco.

## Verificación automatizada

Con PostgreSQL de pruebas migrado, ejecuta desde `backend` el comando `pytest tests/unit/test_enable_banking.py tests/integration/test_personal_banking.py`. Las pruebas generan una clave efímera y sustituyen las llamadas externas. En `frontend` ejecuta `npm run test` y en `mobile` ejecuta `npm run test`. La validación con una aplicación registrada se hace aparte según los pasos anteriores.
