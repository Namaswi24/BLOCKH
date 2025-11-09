// File: DJB_/frontend_/src/components/EmployerDashboard.jsx
// Updated with Delete Job functionality and DELETED status handling

import React, { useState, useEffect, useCallback } from 'react';
import { formatEther, ZeroAddress } from 'ethers'; // Removed unused parseEther
import { Link } from 'react-router-dom';
import { useWeb3Context } from '../contexts/Web3Context';
import './EmployerDashboard.css'; // Ensure CSS is updated

// --- Helper Function ---
const shortenAddress = (address) => {
    if (!address || typeof address !== 'string' || address === ZeroAddress) return 'None';
 if (address.length < 10) return address;
 return `${address.substring(0, 6)}...${address.substring(address.length - 4)}`;
};

// --- Status Map & Colors (Includes DELETED) ---
const JobStatus = {
    0: 'OPEN', 1: 'ASSIGNED', 2: 'AWAITING_APPROVAL',
    3: 'COMPLETED', 4: 'REFUNDED', 5: 'DISPUTED',
    6: 'DELETED' // <<< ADDED
};
const getStatusColor = (status) => {
    const statusLower = status?.toLowerCase().replace('_', '');
    switch (statusLower) {
        case 'open': return '#2ecc71'; // Green
        case 'assigned': return '#f39c12'; // Orange
        case 'awaitingapproval': return '#3498db'; // Blue
        case 'completed': return '#9b59b6'; // Purple
        case 'refunded': return '#7f8c8d'; // Gray
        case 'disputed': return '#e74c3c'; // Red
        case 'deleted': return '#343a40'; // Dark Grey/Black
        default: return '#bdc3c7'; // Light Gray
    }
};
// --- End Status ---


function EmployerDashboard() {
    const { contract, account, provider, setError, signer } = useWeb3Context();
    const [myJobs, setMyJobs] = useState([]);
    const [loading, setLoading] = useState(true);
    const [actionStates, setActionStates] = useState({});

    // Helper to update action state per job
    const updateActionState = (jobId, state, message = '') => {
        // ... (updateActionState function remains the same) ...
        setActionStates(prev => ({ ...prev, [jobId]: state ? { state, message } : null }));
        if (state === 'success' || state === 'error') { setTimeout(() => { setActionStates(prev => { if (prev[jobId]?.state === state) { return { ...prev, [jobId]: null }; } return prev; }); }, 5000); }
    };


    // Fetch jobs posted by the current employer
    const fetchMyJobs = useCallback(async (isInitialLoad = false) => {
        console.log("Fetching employer jobs for account:", account);
        if (!contract || !account || !provider) { /* ... Handle missing context ... */ return; }
        // if (isInitialLoad) setLoading(true); // Only set loading on initial load
        if (setError) setError(''); // Clear global errors

        try {
            const readContract = contract.connect(provider);
            const countBigInt = await readContract.getJobCount();
            const count = Number(countBigInt);
            console.log("Total job count from contract:", count);

            if (count === 0) { setMyJobs([]); setLoading(false); return; }

            const fetchedJobsPromises = [];
            for (let i = count; i >= 1; i--) {
                fetchedJobsPromises.push(
                    (async () => {
                        try {
                            const jobData = await readContract.getJob(i);
                            if (jobData.employer.toLowerCase() === account.toLowerCase()) {
                                const escrowAmount = await readContract.getEscrowAmount(i);
                                const isEscrowed = escrowAmount > 0n && escrowAmount === jobData.budget;
                                const statusNum = Number(jobData.status);
                                // <<< Include DELETED status in mapping >>>
                                const statusText = JobStatus[statusNum] || 'Unknown';

                                return {
                                    id: Number(jobData.id), title: jobData.title,
                                    budget: formatEther(jobData.budget),
                                    freelancer: jobData.freelancer === ZeroAddress ? 'None' : jobData.freelancer,
                                    status: statusText, // Use mapped status text
                                    isEscrowed: isEscrowed, rawStatus: statusNum,
                                    rawBudget: jobData.budget,
                                    // No need to fetch description CID for dashboard
                                };
                            }
                            return null;
                        } catch (jobError) { /* ... Handle job fetch error ... */ return null; }
                    })()
                );
            }
            const results = await Promise.all(fetchedJobsPromises);
            // Filter out nulls and potentially DELETED jobs if you don't want to show them
            const fetchedJobs = results
                .filter(job => job !== null /* && job.rawStatus !== 6 */) // Uncomment to hide deleted
                .sort((a, b) => b.id - a.id);
            setMyJobs(fetchedJobs);
            console.log("Fetched employer jobs:", fetchedJobs.length);
        } catch (err) { /* ... Handle overall fetch error ... */ }
        finally { setLoading(false); } // Always stop loading
    }, [contract, account, provider, setError]);

    // Effect for initial fetch and listeners/polling
    useEffect(() => {
         // ... (Existing useEffect logic for fetch and listeners) ...
         let intervalId = null;
         let listenersAttached = false;

         const setupListeners = () => { /* ... Listener setup ... */ };
         if (contract && account && provider) {
             setLoading(true); // Ensure loading is true before first fetch
             fetchMyJobs(true); // Pass true for initial load
             const cleanupListeners = setupListeners();
             // intervalId = setInterval(() => fetchMyJobs(false), 30000); // Pass false for subsequent polls
             return () => { /* ... Cleanup ... */ };
         } else { setLoading(false); }
    }, [fetchMyJobs, contract, account, provider]);


    // Consolidated Handle Action function
    const handleAction = async (actionType, job) => {
        console.log(`>>> handleAction called with type: "${actionType}", job ID: ${job?.id}`);
        if (!contract || !account || !job || !signer || !job.id) { updateActionState(job?.id || Date.now(), 'error', 'Wallet/Contract/Job Data not ready.'); return; }

        let confirmNeeded = false; let confirmMsg = '';
        // Define confirmations
        if (actionType === 'RELEASE') { /* ... Confirmation ... */ }
        else if (actionType === 'REFUND') { /* ... Confirmation ... */ }
        else if (actionType === 'RAISE_DISPUTE') { /* ... Confirmation ... */ }
        else if (actionType === 'DELETE_JOB') {
            if (job.rawStatus !== 0) { updateActionState(job.id, 'error', 'Can only delete OPEN jobs.'); return; }
            confirmNeeded = true; confirmMsg = `DELETE Job #${job.id}? This refunds escrow (if any) and cannot be undone.`;
        }
         else if (actionType === 'ESCROW') {
             if (job.rawStatus !== 0) { updateActionState(job.id, 'error', 'Can only escrow for OPEN jobs.'); return; }
             if (job.isEscrowed) { updateActionState(job.id, 'error', 'Funds already escrowed.'); return; }
              // No confirmation usually needed
         }

        if (confirmNeeded && !window.confirm(confirmMsg)) { console.log("User cancelled action."); return; }

        updateActionState(job.id, 'loading', `${actionType.replace('_', ' ')} in progress...`);
        if (setError) setError('');
        const actionContract = contract.connect(signer);

        try {
            let tx;
            const internalJobId = job.id;

            switch (actionType) {
                case 'ESCROW':
                    if (job.rawStatus !== 0 || job.isEscrowed) throw new Error("Pre-check failed for Escrow");
                    tx = await actionContract.escrowFunds(internalJobId, { value: job.rawBudget });
                    break;
                case 'RELEASE':
                    if (job.rawStatus !== 2) throw new Error("Pre-check failed for Release");
                    tx = await actionContract.releasePayment(internalJobId);
                    break;
                case 'REFUND':
                     if (job.rawStatus !== 0 || !job.isEscrowed) throw new Error("Pre-check failed for Refund");
                    tx = await actionContract.refundEmployer(internalJobId);
                    break;
                 case 'RAISE_DISPUTE': // Ensure contract has this function
                     if (job.rawStatus !== 1 && job.rawStatus !== 2) throw new Error("Pre-check failed for Dispute");
                     tx = await actionContract.raiseDispute(internalJobId);
                     break;
                case 'DELETE_JOB': // <<< ADDED CASE >>>
                    if (job.rawStatus !== 0) throw new Error("Pre-check failed for Delete");
                    tx = await actionContract.deleteJob(internalJobId);
                    break;
                default:
                    throw new Error(`Invalid dashboard action type: ${actionType}`);
            }

            updateActionState(job.id, 'loading', `Transaction sent...`);
            await tx.wait(1);
            console.log(`${actionType} transaction confirmed for job ${job.id}`);

            if (actionType === 'DELETE_JOB') {
                // For delete, we just refresh, maybe show a temp global message
                 console.log(`Job ${job.id} deleted.`);
                 // Optionally set a temporary global success message via context
            } else {
                 updateActionState(job.id, 'success', `${actionType.replace('_',' ')} successful!`);
            }
            fetchMyJobs(); // Refresh list

        } catch (err) {
            // ... (Improved error handling as before) ...
            console.error(`ERROR during ${actionType} for Job ${job.id}:`, err);
            let specificError = err.reason || err.data?.message || err.message || "An unknown error occurred.";
            specificError = specificError.replace('execution reverted: JobBoard: ', '');
            updateActionState(job.id, 'error', `${actionType.replace('_',' ')} Failed: ${specificError.substring(0,150)}...`);
        }
    };

    // --- Render Logic ---
    if (!account) { return <div className="info-message"><p>Connect wallet...</p></div>; }
    if (loading && myJobs.length === 0) { return <div className="info-message"><p>Loading jobs...</p></div>; }

    return (
        <div className="dashboard-container employer-dashboard">
            <h2>Employer Dashboard</h2>
            <p>Connected as: {shortenAddress(account)}</p>
            <h3>My Posted Jobs</h3>

            {myJobs.length === 0 && !loading ? ( <div className="info-message"><p>No jobs posted yet.</p></div> )
            : (
                <ul className="dashboard-job-list">
                    {myJobs.map((job) => {
                        // Optionally filter out DELETED jobs here if preferred
                        if (job.status === 'DELETED') {
                             return ( // Example: Render deleted jobs differently
                                 <li key={job.id} className="dashboard-job-item deleted-job">
                                     <div className="job-item-header">
                                         <h3><s>{job.title || "Untitled Job"}</s> (Deleted)</h3>
                                         <span className={`status-badge deleted`} style={{ backgroundColor: getStatusColor(job.status) }}>
                                             DELETED
                                         </span>
                                     </div>
                                 </li>
                             );
                        }

                        const currentActionState = actionStates[job.id];
                        const isJobOpen = job.rawStatus === 0;
                        const isJobAssigned = job.rawStatus === 1;
                        const isJobAwaiting = job.rawStatus === 2;
                        const isJobCompleted = job.rawStatus === 3;
                        const isJobRefunded = job.rawStatus === 4;
                        const isJobDisputed = job.rawStatus === 5;

                        const canEscrow = isJobOpen && !job.isEscrowed && !isJobDisputed;
                        const canRelease = isJobAwaiting && !isJobDisputed;
                        const canRefund = isJobOpen && job.isEscrowed && !isJobDisputed;
                        const canDelete = isJobOpen && !isJobDisputed; // Can delete OPEN jobs
                        const canRaiseDispute = (isJobAssigned || isJobAwaiting) && !isJobDisputed;

                        const itemStyle = { borderLeft: `5px solid ${getStatusColor(job.status)}` };

                        return (
                            <li key={job.id} className="dashboard-job-item" style={itemStyle}>
                                <div className="job-item-header">
                                    <h3><Link to={`/job/${job.id}`}>{job.title || "Untitled Job"}</Link></h3>
                                     <span
                                        className={`job-meta-badge status-${job.status?.toLowerCase().replace('_', '')} ${isJobDisputed ? 'disputed-pulse' : ''}`}
                                        style={{ backgroundColor: getStatusColor(job.status) }}
                                        title={`Status: ${job.status}`}
                                    >
                                        {job.status.replace('_', ' ')}
                                    </span>
                                </div>
                                {/* Meta Info - Now inline */}
                                <div className="job-meta-info">
                                    <span>Budget: {job.budget} ETH</span>
                                    <span>Escrowed: {job.isEscrowed ? 'Yes' : 'No'}</span>
                                    <span className="freelancer-info">
                                        Freelancer: {shortenAddress(job.freelancer)}
                                    </span>
                                </div>

                                {/* Action Buttons / Status Area */}
                                <div className="job-actions">
                                    {!isJobCompleted && !isJobRefunded && !isJobDisputed && (
                                        <>
                                            {canEscrow && <button className="action-button escrow" onClick={() => handleAction('ESCROW', job)} disabled={!!currentActionState}>Escrow Funds</button>}
                                            {canRelease && <button className="action-button release" onClick={() => handleAction('RELEASE', job)} disabled={!!currentActionState}>Release Payment</button>}
                                            {canRefund && <button className="action-button refund" onClick={() => handleAction('REFUND', job)} disabled={!!currentActionState} title="Refund possible after 1 min if job stays OPEN">Request Refund</button>}
                                            {canRaiseDispute && <button className="action-button dispute" onClick={() => handleAction('RAISE_DISPUTE', job)} disabled={!!currentActionState}>Raise Dispute</button>}
                                            {/* <<< ADDED DELETE BUTTON >>> */}
                                            {canDelete && <button className="action-button delete" onClick={() => handleAction('DELETE_JOB', job)} disabled={!!currentActionState}>Delete Job</button>}
                                        </>
                                    )}
                                    {/* Final Status Messages */}
                                    {isJobCompleted && <p className="final-status-message success">Job Completed</p>}
                                    {isJobRefunded && <p className="final-status-message">Job Refunded</p>}
                                    {isJobDisputed && <p className="final-status-message disputed">Job Disputed</p>}
                                </div>

                                {/* Action Status Feedback */}
                                {currentActionState && ( <p className={`action-status ${currentActionState.state}`}>{currentActionState.message}</p> )}
                            </li>
                        );
                    })}
                </ul>
            )}
            <div className="dashboard-actions-footer"> <Link to="/post-job" className="post-job-button">Post New Job</Link> </div>
        </div>
    );
}

export default EmployerDashboard;