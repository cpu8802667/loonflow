import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import TicketDetail from '../TicketDetail';

function TicketDetailPage() {
    const { ticketId } = useParams();
    const navigate = useNavigate();
    const [refreshToken, setRefreshToken] = useState(0);
    console.log('ticketId', ticketId)


    return <TicketDetail ticketId={ticketId} refreshToken={refreshToken} onTicketHandledChange={(_, actionType) => {
        if (actionType && ['force_forward', 'force_close'].includes(actionType)) navigate('/ticket/intervene');
        else if (!['add_comment', 'save_draft'].includes(actionType || '')) navigate('/ticket/duty');
        else setRefreshToken(value => value + 1);
    }} />
}

export default TicketDetailPage;
