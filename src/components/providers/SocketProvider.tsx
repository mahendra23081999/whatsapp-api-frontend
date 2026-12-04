"use client";
import { SOCKET } from "@/src/constants/socket";
import { chatApi } from "@/src/redux/api/chatApi";
import { useAppDispatch } from "@/src/redux/hooks";
import { socket } from "@/src/services/socket-setup";
import { SocketProviderProps } from "@/src/types/components";
import { useSocketHandler } from "@/src/utils/hooks/useSocketHandler";
import { useSession } from "next-auth/react";
import { useCallback, useEffect, useRef } from "react";

// While the socket is down, poll the inbox so WhatsApp / Facebook / Instagram / Telegram
// messages keep appearing until the live connection comes back.
const OFFLINE_POLL_INTERVAL_MS = 10000;

const SocketProvider = ({ children }: SocketProviderProps) => {
  const { data: session, status } = useSession();
  const isAuthenticated = status === "authenticated";
  const userId = session?.user?.id;
  const dispatch = useAppDispatch();
  const hasConnectedOnceRef = useRef(false);

  useSocketHandler();

  // Re-fetch chat list + open conversation from the API (catches anything missed while offline)
  const resyncChats = useCallback(() => {
    dispatch(chatApi.util.invalidateTags(["Chats", "Messages"]));
  }, [dispatch]);

  useEffect(() => {
    if (isAuthenticated && userId) {
      if (!socket.connected) {
        socket.connect();
      }

      const handleConnect = () => {
        console.log("Socket connected");
        socket.emit(SOCKET.Emitters.Join_Room, userId);
        socket.emit(SOCKET.Emitters.Set_Online);
        socket.emit(SOCKET.Emitters.Request_Status_Update);

        // On a reconnect the server replays missed events when it can (socket.recovered);
        // otherwise pull fresh data so no incoming message is lost.
        if (hasConnectedOnceRef.current && !socket.recovered) {
          resyncChats();
        }
        hasConnectedOnceRef.current = true;
      };

      const handleConnectError = (error: Error) => {
        console.error("Socket connection failed:", error);
      };

      const handleDisconnect = (reason: string) => {
        console.log("Socket disconnected:", reason);
        // Server-side disconnects are not retried automatically by socket.io
        if (reason === "io server disconnect") {
          socket.connect();
        }
      };

      // Tab comes back to the foreground / network comes back: make sure we are live and in sync
      const handleWakeUp = () => {
        if (document.visibilityState !== "visible") return;
        if (!socket.connected) {
          socket.connect();
        }
        resyncChats();
      };

      socket.on("connect", handleConnect);
      socket.on("connect_error", handleConnectError);
      socket.on("disconnect", handleDisconnect);
      document.addEventListener("visibilitychange", handleWakeUp);
      window.addEventListener("online", handleWakeUp);

      if (socket.connected) {
        hasConnectedOnceRef.current = true;
        socket.emit(SOCKET.Emitters.Join_Room, userId);
      }

      const offlinePoll = setInterval(() => {
        if (!socket.connected && document.visibilityState === "visible") {
          resyncChats();
        }
      }, OFFLINE_POLL_INTERVAL_MS);

      return () => {
        socket.off("connect", handleConnect);
        socket.off("connect_error", handleConnectError);
        socket.off("disconnect", handleDisconnect);
        document.removeEventListener("visibilitychange", handleWakeUp);
        window.removeEventListener("online", handleWakeUp);
        clearInterval(offlinePoll);
      };
    } else {
      hasConnectedOnceRef.current = false;
      if (socket.connected) {
        socket.disconnect();
      }
    }
  }, [isAuthenticated, userId, resyncChats]);

  return <>{children}</>;
};

export default SocketProvider;
