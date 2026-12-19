/** Un punto clave. x, y normalizados a [0, 1] por el ancho y alto de la imagen. */
export interface Point {
  x: number;
  y: number;
  /** Profundidad relativa; más pequeño = más cerca de la cámara. */
  z: number;
  /** Solo en la pose: probabilidad de que el punto sea visible. */
  visibility?: number;
}

/**
 * Todo lo que el sistema sabe de un instante de video.
 * Una seña será una lista de Frame (Etapa 1).
 */
export interface Frame {
  /** Marca de tiempo en ms (performance.now()). */
  t: number;
  /** 21 puntos de la mano izquierda real de la persona, o null si no se ve. */
  leftHand: Point[] | null;
  /** 21 puntos de la mano derecha real de la persona, o null si no se ve. */
  rightHand: Point[] | null;
  /** 33 puntos del cuerpo (usamos sobre todo hombros, codos, muñecas y cara). */
  pose: Point[] | null;
}

export const HAND_POINTS = 21;
export const POSE_POINTS = 33;
