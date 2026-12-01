/*
 * From Uiverse.io by fox-tech0 - https://uiverse.io/fox-tech0/proud-grasshopper-33
 * MIT License, Copyright (c) fox-tech0 (Fox Tech)
 */

'use client';

import React from 'react';
import styles from './NewtonLoader.module.css';

export default function NewtonLoader() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading"
      role="progressbar"
      className={styles.cradleContainer}
    >
      <div className={styles.swing}>
        <div className={styles.swingL} />
        <div />
        <div />
        <div />
        <div />
        <div />
        <div className={styles.swingR} />
      </div>
      <div className={styles.shadow}>
        <div className={styles.shadowL} />
        <div />
        <div />
        <div />
        <div />
        <div />
        <div className={styles.shadowR} />
      </div>
    </div>
  );
}
