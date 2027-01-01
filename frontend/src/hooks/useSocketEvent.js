import { useEffect, useRef } from "react";

import socket from "@/services/socket";

/*
 * Listens to one Socket.IO event for as long as the component is on screen.
 * The newest handler is always used without subscribing again, so a component
 * never ends up with two listeners for the same event.
 */
export const useSocketEvent = (event, handler) => {
  const handlerRef = useRef(handler);

  useEffect(() => {
    handlerRef.current = handler;
  });

  useEffect(() => {
    const listener = (payload) => handlerRef.current(payload ?? {});

    socket.on(event, listener);

    return () => socket.off(event, listener);
  }, [event]);
};

/*
 * Runs after the live connection comes back. Events sent while it was down are
 * gone, so this is where a component reloads what it shows from the server.
 */
export const useReconnect = (handler) => {
  const missedEventsRef = useRef(false);

  useSocketEvent("disconnect", () => {
    missedEventsRef.current = true;
  });

  useSocketEvent("connect_error", () => {
    missedEventsRef.current = true;
  });

  useSocketEvent("connect", () => {
    if (!missedEventsRef.current) return;

    missedEventsRef.current = false;
    handler();
  });
};
