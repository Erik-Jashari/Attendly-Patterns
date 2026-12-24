/** For a student who is behind on payment. Attendance is not affected. */
export default function PaymentWarning() {
  return (
    <p role="alert" className="alert alert-warn">
      <strong>Keni vonesë në pagesë.</strong> Prezenca juaj shënohet normalisht. Ju lutemi kryeni pagesën ose kontaktoni
      administratën.
    </p>
  );
}
