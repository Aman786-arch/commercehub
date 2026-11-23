// Review frontend/build only. Backend service must never load this preloader.
import net from 'node:net';
const original = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const values = Array.isArray(args[0]) ? args[0] : args;
  const first = values[0];
  const options = first && typeof first === 'object' ? first : {port:first,host:values[1]};
  if (!options.path && (String(options.port)==='5432' || /(?:^|\.)neon\.tech$/i.test(options.host??options.hostname??'')))
    throw new Error('REVIEW_FRONTEND_DATABASE_NETWORK_FORBIDDEN');
  return Reflect.apply(original,this,args);
};
