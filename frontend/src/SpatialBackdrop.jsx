import React from 'react';
import { motion } from 'motion/react';
import boardroom from './assets/financial-district-boardroom.jpg';

export default function SpatialBackdrop({ brightness, play, x, y }) {
  return <div className="ambient" aria-hidden="true">
    <motion.div className="ambient-scene" style={{ x: play ? x : 0, y: play ? y : 0, scale: 1.045 }}>
      <div className="ambient-drift" style={{ animationPlayState: play ? 'running' : 'paused' }}>
        <img className="ambient-image" src={boardroom} alt="" />
      </div>
    </motion.div>
    <div className="ambient-glow" style={{ opacity: brightness / 100 }} />
    <div className="ambient-dim" style={{ opacity: (100 - brightness) / 100 * .48 }} />
  </div>;
}
