import { io, type Socket } from 'socket.io-client';

let socketInstance: Socket | null = null;

export function connectSocket(): Socket {
  if (!socketInstance) {
    socketInstance = io('/', {
      withCredentials: true,
      autoConnect: true,
      reconnection: true,
      reconnectionDelay: 1000,
    });
  } else if (!socketInstance.connected) {
    socketInstance.connect();
  }
  return socketInstance;
}

export function getSocket(): Socket | null {
  return socketInstance;
}

export function disconnectSocket(): void {
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
}
