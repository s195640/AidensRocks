import styles from "./ContentBody.module.css";

// maxWidth: optional wider (or narrower) cap for the inner box than the
// default 1000px, e.g. for a photo grid.
const ContentBody = ({ children, fullHeight = true, maxWidth }) => {
  return (
    <div className="additional-content">
      <div
        className={styles.contentBody}
        style={fullHeight ? undefined : { minHeight: "auto" }}
      >
        <div
          className={styles.contentBodyInner}
          style={maxWidth ? { maxWidth } : undefined}
        >
          {children}
        </div>
      </div>
    </div>
  );
};

export default ContentBody;
